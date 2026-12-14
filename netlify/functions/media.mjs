// Generate foto, video & lagu/audio lewat provider (fallback berurutan) + polling status untuk job asinkron.
// Hasil biner disalin ke Netlify Blobs agar URL tetap permanen di riwayat chat.
import { Buffer } from "node:buffer";
import { activeProviders, errMessage, fetchWithTimeout, json, jsonError, providerName, saveMedia, shouldFallback } from "../lib/core.mjs";

const ENDPOINTS = {
  image: ["/images/generations"],
  video: ["/videos", "/video/generations", "/videos/generations"],
  audio: ["/audio/generations", "/music/generations", "/audio/speech"],
};
const DEFAULT_MODELS = { image: "gpt-image-1", video: "sora-2", audio: "suno-v4" };
const LABEL = { image: "foto", video: "video", audio: "lagu/audio" };
const DONE = new Set(["completed", "complete", "succeeded", "success", "done", "finished", "ready"]);
const FAIL = new Set(["failed", "failure", "error", "cancelled", "canceled", "expired", "rejected"]);
const EXT = { image: "png", video: "mp4", audio: "mp3" };
const MAX_DOWNLOAD = 80 * 1024 * 1024;

class Unsupported extends Error {}

function bodyFor(type, ep, model, prompt, extra) {
  if (ep === "/audio/speech") return { model, input: prompt, voice: extra.voice || "alloy", response_format: "mp3" };
  const b = { model, prompt };
  if (type === "image") {
    b.n = 1;
    if (extra.size) b.size = extra.size;
  }
  if (type === "video") {
    if (extra.seconds) b.seconds = String(extra.seconds);
    if (extra.size) b.size = extra.size;
  }
  if (type === "audio" && extra.lyrics) b.lyrics = extra.lyrics;
  return b;
}

const first = (...vals) => vals.find((v) => typeof v === "string" && v);
function pickUrl(j) {
  if (!j || typeof j !== "object") return "";
  const d = Array.isArray(j.data) ? j.data[0] : j.data;
  const out = Array.isArray(j.output) ? j.output[0] : j.output;
  const res = Array.isArray(j.results) ? j.results[0] : j.result;
  return (
    first(
      j.url, j.video_url, j.audio_url, j.image_url, j.output_url, j.download_url,
      d && d.url, d && d.video_url, d && d.audio_url, d && d.image_url,
      typeof out === "string" ? out : out && out.url,
      res && (typeof res === "string" ? res : res.url),
      j.video && j.video.url, j.audio && j.audio.url,
      Array.isArray(d && d.clips) && d.clips[0] && d.clips[0].audio_url,
      Array.isArray(j.clips) && j.clips[0] && j.clips[0].audio_url
    ) || ""
  );
}
function pickB64(j) {
  if (!j || typeof j !== "object") return "";
  const d = Array.isArray(j.data) ? j.data[0] : j.data;
  return first(d && d.b64_json, j.b64_json, j.audio && j.audio.data, d && d.b64) || "";
}
const pickId = (j) => {
  const d = j && (Array.isArray(j.data) ? j.data[0] : j.data);
  return first(j && j.id, j && j.task_id, j && j.job_id, j && j.generation_id, d && d.id, d && d.task_id) || "";
};
const pickStatus = (j) => {
  const d = j && (Array.isArray(j.data) ? j.data[0] : j.data);
  return String((j && (j.status || j.state)) || (d && (d.status || d.state)) || "").toLowerCase();
};
const pickProgress = (j) => {
  const v = j && (j.progress ?? (j.data && j.data.progress));
  return typeof v === "number" ? v : null;
};

async function persistUrl(url, type) {
  try {
    if (url.startsWith("data:")) {
      const m = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
      if (!m) return { url };
      const buf = m[2] ? Buffer.from(m[3], "base64") : Buffer.from(decodeURIComponent(m[3]));
      return await saveMedia(buf, m[1], EXT[type]);
    }
    const r = await fetchWithTimeout(url, {}, 25000);
    if (!r.ok) return { url };
    const len = Number(r.headers.get("content-length") || 0);
    if (len > MAX_DOWNLOAD) return { url };
    const buf = Buffer.from(await r.arrayBuffer());
    const ct = r.headers.get("content-type") || "";
    return await saveMedia(buf, /^(image|video|audio)\//.test(ct) ? ct : "", EXT[type]);
  } catch {
    return { url };
  }
}

async function handleResponse(r, type, ctx) {
  const ct = (r.headers.get("content-type") || "").toLowerCase();
  if (/^(image|video|audio)\/|octet-stream/.test(ct)) {
    const saved = await saveMedia(Buffer.from(await r.arrayBuffer()), ct.includes("octet") ? "" : ct, EXT[type]);
    return { status: "done", ...saved };
  }
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error("Respons tidak dikenali: " + text.slice(0, 160)); }
  if (j.error) throw new Error(errMessage(text));
  const st = pickStatus(j);
  if (FAIL.has(st)) throw new Error(errMessage(JSON.stringify(j.error || j.failure_reason || j.message || j)) || "Job gagal.");
  const b64 = pickB64(j);
  if (b64) return { status: "done", ...(await saveMedia(Buffer.from(b64, "base64"), "", EXT[type])) };
  const url = pickUrl(j);
  if (url && (!st || DONE.has(st))) return { status: "done", ...(await persistUrl(url, type)) };
  const id = pickId(j);
  if (id && !DONE.has(st)) return { status: "pending", jobId: id, ep: ctx.ep, p: ctx.p, progress: pickProgress(j), state: st || "queued" };
  if (id && DONE.has(st) && type === "video") return { status: "fetch-content", jobId: id };
  throw new Error("Server tidak mengembalikan URL/data media maupun ID job.");
}

async function create(type, prompt, model, extra) {
  const providers = await activeProviders();
  if (!providers.length) return jsonError(503, "Belum ada provider aktif. Admin perlu menambahkannya di /admin.html.");
  const failures = [];
  let unsupported = 0;
  for (let i = 0; i < providers.length; i++) {
    const p = providers[i];
    let moveOn = false;
    for (const ep of ENDPOINTS[type]) {
      let r;
      try {
        r = await fetchWithTimeout(
          p.baseUrl + ep,
          { method: "POST", headers: { Authorization: "Bearer " + p.apiKey, "Content-Type": "application/json" }, body: JSON.stringify(bodyFor(type, ep, model, prompt, extra)) },
          type === "image" ? 55000 : 40000
        );
      } catch (e) {
        failures.push(`${providerName(p, i)}: ${e.message || "network error"}`);
        moveOn = true;
        break;
      }
      if (r.status === 404 || r.status === 405 || r.status === 501) {
        unsupported++;
        continue;
      }
      if (!r.ok) {
        const t = await r.text().catch(() => "");
        if (shouldFallback(r.status)) {
          failures.push(`${providerName(p, i)}: HTTP ${r.status} ${errMessage(t)}`);
          moveOn = true;
          break;
        }
        const msg = errMessage(t);
        if (/not support|unsupported|does not exist|invalid model|unknown model|model_not_found/i.test(msg)) {
          return jsonError(422, `Model "${model}" tidak mendukung pembuatan ${LABEL[type]} di endpoint ini: ${msg}`);
        }
        return jsonError(r.status, msg || `HTTP ${r.status}`);
      }
      try {
        let out = await handleResponse(r, type, { ep, p: p.id });
        if (out.status === "fetch-content") out = await fetchContent(p, ep, out.jobId, type);
        return json(200, { ...out, provider: providerName(p, i), model });
      } catch (e) {
        return jsonError(502, e.message);
      }
    }
    if (!moveOn) failures.push(`${providerName(p, i)}: endpoint ${LABEL[type]} tidak tersedia`);
  }
  if (unsupported && failures.every((f) => f.includes("tidak tersedia"))) {
    return jsonError(501, `Endpoint/provider yang terdaftar tidak mendukung pembuatan ${LABEL[type]} (dicoba: ${ENDPOINTS[type].join(", ")}).`);
  }
  return jsonError(502, "Semua entry provider gagal. " + failures.join(" | "));
}

async function fetchContent(p, ep, id, type) {
  const r = await fetchWithTimeout(`${p.baseUrl}${ep}/${encodeURIComponent(id)}/content`, { headers: { Authorization: "Bearer " + p.apiKey } }, 45000);
  if (!r.ok) throw new Error(`Gagal mengunduh hasil (${r.status}): ${errMessage(await r.text().catch(() => ""))}`);
  const ct = r.headers.get("content-type") || "";
  if (ct.includes("json")) {
    const j = await r.json();
    const url = pickUrl(j);
    if (!url) throw new Error("Hasil selesai tetapi URL konten tidak ditemukan.");
    return { status: "done", ...(await persistUrl(url, type)) };
  }
  return { status: "done", ...(await saveMedia(Buffer.from(await r.arrayBuffer()), ct, EXT[type])) };
}

async function status(type, jobId, ep, pid) {
  if (!ENDPOINTS[type].includes(ep)) return jsonError(400, "Endpoint job tidak valid.");
  const providers = await activeProviders();
  const idx = providers.findIndex((x) => x.id === pid);
  if (idx < 0) return jsonError(404, "Provider untuk job ini sudah tidak aktif.");
  const p = providers[idx];
  let r;
  try {
    r = await fetchWithTimeout(`${p.baseUrl}${ep}/${encodeURIComponent(jobId)}`, { headers: { Authorization: "Bearer " + p.apiKey } }, 20000);
  } catch (e) {
    return json(200, { status: "pending", jobId, ep, p: pid, state: "retrying", note: e.message });
  }
  if (r.status === 404 || r.status === 405) return jsonError(501, `Provider tidak menyediakan endpoint status ${LABEL[type]}.`);
  if (!r.ok) {
    const t = await r.text().catch(() => "");
    if (shouldFallback(r.status)) return json(200, { status: "pending", jobId, ep, p: pid, state: "retrying", note: `HTTP ${r.status}` });
    return jsonError(r.status, errMessage(t));
  }
  try {
    let out = await handleResponse(r, type, { ep, p: pid });
    if (out.status === "fetch-content") out = await fetchContent(p, ep, jobId, type);
    if (out.status === "pending") out.jobId = jobId;
    return json(200, { ...out, provider: providerName(p, idx) });
  } catch (e) {
    return jsonError(502, e.message);
  }
}

export default async (req) => {
  if (req.method !== "POST") return jsonError(405, "Gunakan POST.");
  let b;
  try { b = await req.json(); } catch { return jsonError(400, "Body bukan JSON yang valid."); }
  const type = String(b.type || "");
  if (!ENDPOINTS[type]) return jsonError(400, "Tipe media harus image, video, atau audio.");
  if (b.action === "status") return status(type, String(b.jobId || ""), String(b.ep || ""), String(b.p || ""));
  const prompt = String(b.prompt || "").trim();
  if (!prompt) return jsonError(400, "Prompt wajib diisi.");
  if (prompt.length > 8000) return jsonError(400, "Prompt terlalu panjang (maks 8000 karakter).");
  const model = String(b.model || "").trim() || DEFAULT_MODELS[type];
  return create(type, prompt, model, { size: b.size, seconds: b.seconds, voice: b.voice, lyrics: b.lyrics });
};

export const config = { path: "/api/media" };
