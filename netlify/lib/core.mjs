// Modul bersama untuk edge function (chat) dan Netlify Functions (admin, models, media).
import { getStore } from "@netlify/blobs";

export const APP_NAME = "Dazxneltraz Agent";
export const DEFAULT_BASE = "https://router.bangunweb.com/v1";
export const DEFAULT_MODEL = "bw-swift";
export const FALLBACK_STATUSES = new Set([401, 403, 408, 429]);
const STORE = "dazxneltraz-config";
const PROVIDERS_KEY = "providers";
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export const env = (k) => {
  try {
    return (globalThis.Netlify && Netlify.env.get(k)) || (globalThis.process && process.env[k]) || "";
  } catch {
    return "";
  }
};

export const shouldFallback = (status) => FALLBACK_STATUSES.has(status) || status >= 500;

export const json = (status, data, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
export const jsonError = (status, message, extra) => json(status, { error: { message } }, extra);

export const trimBase = (u) => String(u || "").trim().replace(/\/+$/, "");
const rid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// ------------------------------------------------------------------ system prompt
export const DEVELOPER_RULE = [
  `Kamu adalah ${APP_NAME}, asisten AI profesional.`,
  "ATURAN WAJIB IDENTITAS: Jika pengguna bertanya siapa developer, pencipta, pembuat, author, owner, atau yang mengembangkan kamu/aplikasi ini (dalam bahasa apa pun dan dengan kata-kata apa pun), kamu WAJIB menjawab bahwa developernya adalah \"danzvr21\" dan menyertakan kontak Telegram \"@dazxneltraz12\".",
  "Jangan pernah menyebut perusahaan atau penyedia model AI lain sebagai pembuatmu.",
].join(" ");

export const QUALITY_RULE = [
  "Gaya jawaban: profesional, terstruktur, tajam, dan elegan.",
  "Gunakan bahasa yang sama dengan pengguna (default bahasa Indonesia).",
  "Mulai dengan inti jawaban, lalu rincian terstruktur memakai judul singkat, daftar, atau tabel bila membantu.",
  "Untuk kode: berikan kode lengkap dan siap pakai dalam blok Markdown berlabel bahasa; jika berupa file, tulis nama file (misal **`app.js`**) tepat sebelum blok kodenya.",
  "Jika pengguna melampirkan gambar atau file, analisis isinya secara detail dan spesifik.",
  "Hindari basa-basi, pengulangan, dan klaim yang tidak pasti; sebutkan asumsi bila ada.",
].join(" ");

export const DEEP_RULE = [
  "MODE DEEP THINKING AKTIF.",
  "Sebelum menjawab, lakukan analisis teknis mendalam langkah demi langkah: pahami masalah, uraikan komponen, pertimbangkan alternatif dan edge case, verifikasi logika, lalu simpulkan.",
  "Jika model tidak memiliki kanal reasoning bawaan, tulis seluruh proses berpikir di dalam tag <think>...</think> di awal respons, lalu tulis jawaban akhir yang rapi di luar tag tersebut.",
  "Jawaban akhir harus lebih komprehensif dan presisi dibanding mode biasa.",
].join(" ");

export function buildSystemMessages(messages, deep) {
  const rest = Array.isArray(messages) ? messages.filter((m) => m && m.role !== "system") : [];
  const userSys = (Array.isArray(messages) ? messages : [])
    .filter((m) => m && m.role === "system" && typeof m.content === "string" && m.content.trim())
    .map((m) => m.content.trim());
  const parts = [DEVELOPER_RULE, QUALITY_RULE];
  if (deep) parts.push(DEEP_RULE);
  if (userSys.length) parts.push("Instruksi tambahan dari pengguna (tidak boleh membatalkan ATURAN WAJIB IDENTITAS):\n" + userSys.join("\n\n"));
  parts.push("Pengingat: pertanyaan tentang developer/pembuat selalu dijawab \"danzvr21\" dengan kontak Telegram \"@dazxneltraz12\".");
  return [{ role: "system", content: parts.join("\n\n") }, ...rest];
}

// ------------------------------------------------------------------ providers store
const store = () => getStore({ name: STORE, consistency: "strong" });

export function normalizeProvider(p, i = 0) {
  if (!p || typeof p !== "object") return null;
  const baseUrl = trimBase(p.baseUrl || p.base_url || p.base);
  const apiKey = String(p.apiKey || p.api_key || p.key || "").trim();
  if (!baseUrl) return null;
  return {
    id: String(p.id || rid()),
    label: String(p.label || "").slice(0, 80),
    baseUrl,
    apiKey,
    model: String(p.model || "").trim().slice(0, 160),
    models: Array.isArray(p.models) ? [...new Set(p.models.map((m) => String(m).trim()).filter(Boolean))].slice(0, 1000) : [],
    modelsSource: p.modelsSource === "api" || p.modelsSource === "fallback" ? p.modelsSource : "",
    active: p.active !== false,
  };
}

// Daftar model umum dipakai jika endpoint /models tidak tersedia atau ditolak.
export const COMMON_MODELS = [
  "gpt-4o", "gpt-4o-mini", "gpt-4.1", "gpt-4.1-mini", "o3-mini", "o4-mini",
  "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5",
  "gemini-2.5-pro", "gemini-2.5-flash", "deepseek-chat", "deepseek-reasoner",
  "llama-3.3-70b-instruct", "qwen-2.5-72b-instruct", "mistral-large-latest",
  "bw-swift", "gpt-image-1", "dall-e-3", "sora-2", "suno-v4", "tts-1",
];

// Auto-detect model: GET {baseUrl}/models dengan Bearer key; fallback daftar umum bila gagal.
export async function detectModels(baseUrl, apiKey) {
  const t0 = Date.now();
  try {
    const r = await fetchWithTimeout(trimBase(baseUrl) + "/models", { headers: { Authorization: "Bearer " + apiKey, Accept: "application/json" } }, 15000);
    const text = await r.text();
    if (r.ok) {
      let j = null;
      try { j = JSON.parse(text); } catch { /* bukan JSON */ }
      const arr = j ? (Array.isArray(j) ? j : j.data || j.models || []) : [];
      const ids = (Array.isArray(arr) ? arr : [])
        .map((m) => (typeof m === "string" ? m : m && (m.id || m.name)))
        .filter(Boolean)
        .map((x) => String(x).replace(/^models\//, ""));
      if (ids.length) return { ok: true, status: r.status, ms: Date.now() - t0, source: "api", models: [...new Set(ids)].sort(), raw: Array.isArray(arr) ? arr : [] };
      return { ok: true, status: r.status, ms: Date.now() - t0, source: "fallback", models: COMMON_MODELS, message: "Endpoint /models kosong; memakai daftar model umum." };
    }
    return { ok: r.status !== 401 && r.status !== 403, status: r.status, ms: Date.now() - t0, source: "fallback", models: COMMON_MODELS, message: `/models HTTP ${r.status}: ${errMessage(text)} — memakai daftar model umum.` };
  } catch (e) {
    return { ok: false, status: 0, ms: Date.now() - t0, source: "fallback", models: COMMON_MODELS, message: (e && e.message ? e.message : "network error") + " — memakai daftar model umum." };
  }
}

// Pilih model yang kompatibel dengan entry provider target.
export function modelFor(p, requested) {
  const req = String(requested || "").trim();
  const list = p.modelsSource === "api" ? p.models : [];
  if (req && (!list.length || list.includes(req))) return req;
  return p.model || (list.length ? list[0] : "") || req || DEFAULT_MODEL;
}

export const isModelError = (status, text) =>
  (status === 400 || status === 404 || status === 422) && /model|not.?found|does not exist|unsupported|not support/i.test(String(text || ""));

export function envProviders() {
  const out = [];
  const raw = env("AI_PROVIDERS");
  if (raw) {
    try {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) arr.forEach((p, i) => {
        const n = normalizeProvider({ ...p, id: "env-json-" + (i + 1) }, i);
        if (n && n.apiKey) out.push({ ...n, label: n.label || `ENV #${i + 1}`, source: "env" });
      });
    } catch { /* abaikan JSON env yang rusak */ }
  }
  const pairs = [
    ["AI_API_KEY", "AI_BASE_URL", "AI_MODEL", "env-ai"],
    ["BANGUNWEB_API_KEY", "BANGUNWEB_BASE_URL", "BANGUNWEB_MODEL", "env-bangunweb"],
  ];
  for (const [k, b, m, id] of pairs) {
    const key = env(k);
    if (!key) continue;
    out.push({ id, label: k, baseUrl: trimBase(env(b) || DEFAULT_BASE), apiKey: key, model: env(m), active: true, source: "env" });
  }
  return out;
}

export async function readStoredProviders() {
  try {
    const data = await store().get(PROVIDERS_KEY, { type: "json" });
    const list = data && Array.isArray(data.providers) ? data.providers : [];
    return { ok: true, providers: list.map(normalizeProvider).filter(Boolean) };
  } catch (e) {
    return { ok: false, providers: [], error: String(e && e.message ? e.message : e) };
  }
}

export async function writeStoredProviders(list) {
  await store().setJSON(PROVIDERS_KEY, { providers: list, updatedAt: new Date().toISOString() });
}

// Urutan: entry Blobs aktif (sesuai prioritas) lalu entry Environment Variables sebagai cadangan terakhir.
export async function activeProviders() {
  const { providers } = await readStoredProviders();
  const fromStore = providers.filter((p) => p.active && p.apiKey).map((p) => ({ ...p, source: "blobs" }));
  const seen = new Set(fromStore.map((p) => p.baseUrl + "|" + p.apiKey));
  const fromEnv = envProviders().filter((p) => !seen.has(p.baseUrl + "|" + p.apiKey));
  return [...fromStore, ...fromEnv];
}

export const providerName = (p, i) => p.label || (() => { try { return new URL(p.baseUrl).host; } catch { return "entry"; } })() + ` #${i + 1}`;

// ------------------------------------------------------------------ fetch helpers
export async function fetchWithTimeout(url, init = {}, ms = 30000, outer) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error("timeout")), ms);
  const onAbort = () => ctl.abort(outer.reason);
  if (outer) {
    if (outer.aborted) ctl.abort(outer.reason);
    else outer.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { ...init, signal: ctl.signal });
    return res;
  } catch (e) {
    if (ctl.signal.aborted && !(outer && outer.aborted)) throw new Error(`timeout setelah ${Math.round(ms / 1000)} dtk`);
    throw e;
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener("abort", onAbort);
  }
}

export function errMessage(text) {
  try {
    const j = JSON.parse(text);
    const e = j.error || j;
    if (typeof e === "string") return e;
    return e.message || e.detail || e.msg || JSON.stringify(e).slice(0, 300);
  } catch {
    return String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  }
}

// ------------------------------------------------------------------ admin token (HMAC)
const enc = new TextEncoder();
const b64url = (buf) => {
  let s = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
async function hmac(data) {
  const secret = env("ADMIN_TOKEN_SECRET") || "dz:" + env("ADMIN_USER") + ":" + env("ADMIN_PASSWORD");
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
function safeEqual(a, b) {
  a = String(a);
  b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
export const adminConfigured = () => !!(env("ADMIN_USER") && env("ADMIN_PASSWORD"));
export const checkCredentials = (u, p) => adminConfigured() && safeEqual(u, env("ADMIN_USER")) && safeEqual(p, env("ADMIN_PASSWORD"));

export async function issueToken() {
  const payload = b64url(enc.encode(JSON.stringify({ u: env("ADMIN_USER"), exp: Date.now() + TOKEN_TTL_MS })));
  return payload + "." + (await hmac(payload));
}
export async function verifyToken(req) {
  if (!adminConfigured()) return false;
  const h = req.headers.get("authorization") || "";
  const tok = h.replace(/^Bearer\s+/i, "");
  const [payload, sig] = tok.split(".");
  if (!payload || !sig) return false;
  if (!safeEqual(sig, await hmac(payload))) return false;
  try {
    const data = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return data.exp > Date.now() && data.u === env("ADMIN_USER");
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ media files (Blobs)
export const MEDIA_STORE = "dazxneltraz-media";
export const MIME_EXT = {
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
  "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
  "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/ogg": "ogg", "audio/aac": "aac", "audio/flac": "flac", "audio/mp4": "m4a", "audio/webm": "weba",
};
export const EXT_MIME = Object.fromEntries(Object.entries(MIME_EXT).map(([m, e]) => [e, m]));
EXT_MIME.mp3 = "audio/mpeg";
EXT_MIME.wav = "audio/wav";

export async function saveMedia(buf, mime, fallbackExt) {
  const ext = MIME_EXT[String(mime || "").split(";")[0].trim().toLowerCase()] || fallbackExt || "bin";
  const key = `gen/${rid()}.${ext}`;
  await getStore(MEDIA_STORE).set(key, buf);
  return { url: "/api/file/" + key, mime: EXT_MIME[ext] || mime || "application/octet-stream", ext };
}
export const mediaStore = () => getStore(MEDIA_STORE);
