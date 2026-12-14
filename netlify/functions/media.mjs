// Generate foto & video lewat provider berprioritas. Hasil disimpan di Netlify Blobs agar permanen.
import { auth, errMsg, fail, fallbackError, json, loadConfig, mediaStore, withFallback } from "../lib/core.mjs";

const TYPES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime" };
const extOf = (ct, fb) => (Object.entries(TYPES).find(([, v]) => ct && ct.includes(v)) || [fb])[0];
const enc = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "");
const dec = (s) => { try { return JSON.parse(atob(s)); } catch { return null; } };

async function saveBytes(bytes, ext) {
  const key = `${ext === "mp4" || ext === "webm" || ext === "mov" ? "vid" : "img"}-${crypto.randomUUID()}.${ext}`;
  await mediaStore().set(key, bytes);
  return "/api/media/file/" + key;
}
async function persistUrl(url, fbExt, ms = 20000) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    if (!r.ok) return url;
    const buf = await r.arrayBuffer();
    if (buf.byteLength > 45e6) return url;
    return await saveBytes(buf, extOf(r.headers.get("content-type"), fbExt));
  } catch {
    return url;
  }
}
const b64ToBytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
async function fromDataUrl(u) {
  const m = /^data:([^;]+);base64,(.+)$/.exec(u);
  return m ? saveBytes(b64ToBytes(m[2]), extOf(m[1], "png")) : u;
}

// Cari URL media di berbagai bentuk respons.
function findMedia(j) {
  const d = Array.isArray(j?.data) ? j.data[0] : j?.data || j;
  if (d?.b64_json) return { b64: d.b64_json };
  const url = d?.url || d?.video_url || d?.image_url || j?.url || j?.video_url || j?.output?.[0] || (Array.isArray(j?.output) ? null : j?.output?.url) || d?.video?.url;
  if (url && typeof url === "string") return { url };
  const msg = j?.choices?.[0]?.message;
  const img = msg?.images?.[0]?.image_url?.url || msg?.images?.[0]?.url;
  if (img) return { url: img };
  const md = typeof msg?.content === "string" && /!\[[^\]]*\]\(([^)\s]+)\)|(https?:\/\/\S+\.(?:png|jpe?g|webp|gif|mp4))/i.exec(msg.content);
  if (md) return { url: md[1] || md[2] };
  return null;
}
const statusOf = (j) => String(j?.status || j?.state || j?.data?.status || "").toLowerCase();
const DONE = /complete|succeed|success|done|finish|ready/;
const FAILED = /fail|error|cancel|reject/;

async function finalize(found, fbExt) {
  if (found.b64) return saveBytes(b64ToBytes(found.b64), fbExt);
  if (found.url.startsWith("data:")) return fromDataUrl(found.url);
  return persistUrl(found.url, fbExt);
}

async function genImage(cfg, { prompt, model, size }) {
  const mdl = model || cfg.imageModel;
  if (!mdl) return fail(400, "Model gambar belum dipilih. Pilih model gambar di pemilih model, atau admin mengisi Model Gambar default.");
  const post = (p, path, body) =>
    fetch(p.baseUrl + path, { method: "POST", headers: { ...auth(p), "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(55000) });
  const r = await withFallback(cfg.active, async (p) => {
    const body = { model: mdl, prompt, n: 1 };
    if (size) body.size = size;
    let res = await post(p, "/images/generations", body);
    // Beberapa router hanya mendukung gambar lewat chat/completions (mis. model Gemini image).
    if (res.status === 404 || res.status === 405 || res.status === 400) {
      const t = await res.clone().text();
      if (res.status !== 400 || /endpoint|not support|chat/i.test(t)) {
        res = await post(p, "/chat/completions", { model: mdl, stream: false, modalities: ["image", "text"], messages: [{ role: "user", content: prompt }] });
      }
    }
    return res;
  });
  if (!r.res) return fallbackError(r);
  const j = await r.res.json().catch(() => null);
  const found = findMedia(j);
  if (!found) return fail(422, "Model tidak mengembalikan gambar. Kemungkinan model ini tidak mendukung generate gambar.", { raw: JSON.stringify(j).slice(0, 300) });
  return json(200, { status: "done", kind: "image", url: await finalize(found, "png"), model: mdl, revised: j?.data?.[0]?.revised_prompt || "" });
}

async function genVideo(cfg, { prompt, model, size, seconds }) {
  const mdl = model || cfg.videoModel;
  if (!mdl) return fail(400, "Model video belum dipilih. Pilih model video di pemilih model, atau admin mengisi Model Video default.");
  let path = "";
  const r = await withFallback(cfg.active, async (p) => {
    const body = { model: mdl, prompt };
    if (size) body.size = size;
    if (seconds) body.seconds = String(seconds);
    for (const ep of ["/videos", "/videos/generations", "/video/generations"]) {
      const res = await fetch(p.baseUrl + ep, { method: "POST", headers: { ...auth(p), "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(55000) });
      if (res.status !== 404 && res.status !== 405) { path = ep; return res; }
    }
    return new Response(JSON.stringify({ error: { message: "Provider tidak punya endpoint video." } }), { status: 404 });
  });
  if (!r.res) return fallbackError(r);
  const j = await r.res.json().catch(() => null);
  const found = findMedia(j);
  if (found && !/queue|pending|progress|process/.test(statusOf(j))) return json(200, { status: "done", kind: "video", url: await finalize(found, "mp4"), model: mdl });
  const id = j?.id || j?.task_id || j?.data?.id || j?.data?.task_id;
  if (!id) return fail(422, "Respons video tidak dikenali (tidak ada URL maupun ID tugas).", { raw: JSON.stringify(j).slice(0, 300) });
  return json(200, { status: "pending", kind: "video", job: enc({ p: r.provider.id, b: r.provider.baseUrl, id, path }), progress: j?.progress ?? null, model: mdl });
}

async function pollVideo(cfg, job) {
  const jb = dec(job || "");
  if (!jb) return fail(400, "Job tidak valid.");
  const p = cfg.active.find((x) => x.id === jb.p) || cfg.active.find((x) => x.baseUrl === jb.b);
  if (!p) return fail(410, "Provider untuk job ini sudah tidak aktif.");
  const res = await fetch(`${p.baseUrl}${jb.path}/${encodeURIComponent(jb.id)}`, { headers: auth(p), signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  if (!res.ok) return fail(res.status, "Gagal mengecek status video: " + errMsg(text));
  let j = null;
  try { j = JSON.parse(text); } catch { /* abaikan */ }
  const st = statusOf(j);
  if (FAILED.test(st)) return json(200, { status: "error", message: errMsg(JSON.stringify(j?.error || j)) });
  const found = findMedia(j);
  if (found && (!st || DONE.test(st))) return json(200, { status: "done", kind: "video", url: await finalize(found, "mp4") });
  if (DONE.test(st)) {
    // Gaya OpenAI: konten diunduh dari /videos/{id}/content
    const c = await fetch(`${p.baseUrl}${jb.path}/${encodeURIComponent(jb.id)}/content`, { headers: auth(p), signal: AbortSignal.timeout(50000) });
    if (!c.ok) return fail(c.status, "Video selesai tetapi gagal diunduh: " + errMsg(await c.text()));
    return json(200, { status: "done", kind: "video", url: await saveBytes(await c.arrayBuffer(), extOf(c.headers.get("content-type"), "mp4")) });
  }
  return json(200, { status: "pending", progress: j?.progress ?? null, state: st || "processing" });
}

export default async (req) => {
  const url = new URL(req.url);
  const parts = url.pathname.split("/").filter(Boolean); // api, media, ...
  if (parts[2] === "file" && parts[3]) {
    const key = parts.slice(3).join("/");
    const data = await mediaStore().get(key, { type: "stream" });
    if (!data) return fail(404, "File media tidak ditemukan.");
    return new Response(data, { headers: { "content-type": TYPES[key.split(".").pop()] || "application/octet-stream", "cache-control": "public, max-age=31536000, immutable" } });
  }
  const cfg = await loadConfig();
  if (!cfg.active.length) return fail(503, "Belum ada provider aktif. Admin perlu menambahkan provider di /admin.html.");
  if (parts[2] === "status") return pollVideo(cfg, url.searchParams.get("job"));
  if (req.method !== "POST") return fail(405, "Gunakan POST.");
  const body = await req.json().catch(() => ({}));
  const prompt = String(body.prompt || "").trim().slice(0, 4000);
  if (!prompt) return fail(400, "Prompt wajib diisi.");
  try {
    return body.type === "video" ? await genVideo(cfg, { ...body, prompt }) : await genImage(cfg, { ...body, prompt });
  } catch (e) {
    return fail(504, e?.name === "TimeoutError" ? "Provider terlalu lama merespons. Coba lagi." : String(e?.message || e));
  }
};

export const config = { path: ["/api/media", "/api/media/status", "/api/media/file/*"] };
