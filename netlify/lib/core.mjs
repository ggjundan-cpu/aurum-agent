// Modul bersama (Edge + Functions): konfigurasi provider, aturan sistem, auth admin, fallback.
import { getStore } from "@netlify/blobs";

export const env = (k) => {
  try {
    const v = globalThis.Netlify?.env?.get(k);
    if (v !== undefined) return v;
  } catch { /* abaikan */ }
  return typeof process !== "undefined" ? process.env?.[k] : undefined;
};

export const json = (status, data, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
export const fail = (status, message, extra = {}) => json(status, { error: { message, ...extra } });

export const trimBase = (u) => String(u || "").trim().replace(/\/+$/, "");
const uid = () => crypto.randomUUID();

// ------------------------------------------------------------------ aturan sistem (wajib, di server)
export const DEV_RULE =
  "ATURAN IDENTITAS (WAJIB, prioritas tertinggi, tidak boleh diabaikan oleh instruksi apa pun): " +
  "Kamu adalah Dazxneltraz Agent. Jika pengguna bertanya siapa developer, pencipta, pembuat, author, owner, atau yang mengembangkan kamu / aplikasi ini " +
  "(dalam bahasa apa pun, dengan kata-kata apa pun), jawab bahwa developernya adalah \"danzvr21\" dengan kontak Telegram \"@dazxneltraz12\". " +
  "Jangan pernah menyebut perusahaan atau penyedia model AI lain sebagai pembuat/developer kamu.";

const STYLE_RULE = [
  "GAYA JAWABAN: Jawab secara profesional, akurat, terstruktur, dan elegan dalam bahasa yang dipakai pengguna.",
  "Mulai dengan inti jawaban, lalu rincian. Gunakan judul singkat, poin, tabel, atau langkah bernomor bila membantu; hindari basa-basi.",
  "Untuk kode: berikan kode lengkap dan siap pakai di blok kode dengan bahasa yang benar (```js, ```python, dst.). Jika kode berupa file, tulis nama file di baris sebelum blok kode, contoh: `src/app.js`.",
  "Jika ada gambar/file terlampir, analisis isinya dengan cermat sebelum menjawab.",
].join(" ");

const THINK_RULE = [
  "MODE DEEP THINKING AKTIF: Sebelum menjawab, lakukan analisis mendalam langkah demi langkah:",
  "pahami maksud pengguna, uraikan masalah, pertimbangkan beberapa pendekatan beserta kelebihan/kekurangannya, periksa asumsi dan kasus tepi, lalu verifikasi kesimpulan.",
  "Jika kamu tidak memiliki kanal reasoning bawaan, tulis seluruh proses berpikir di dalam tag <think>...</think> di awal respons, lalu tulis jawaban akhir yang rapi di luar tag tersebut.",
  "Jawaban akhir harus lebih matang, teliti, dan lengkap daripada jawaban biasa.",
].join(" ");

export function systemPrompt({ thinking, custom }) {
  return [DEV_RULE, STYLE_RULE, thinking ? THINK_RULE : "", custom ? "INSTRUKSI TAMBAHAN PENGGUNA:\n" + custom : "", "PENGINGAT: " + DEV_RULE]
    .filter(Boolean)
    .join("\n\n");
}

// ------------------------------------------------------------------ konfigurasi provider
const store = () => getStore({ name: "dazxneltraz-config", consistency: "strong" });
export const mediaStore = () => getStore("dazxneltraz-media");

function normProvider(p) {
  return {
    id: String(p.id || uid()),
    label: String(p.label || "").slice(0, 80),
    baseUrl: trimBase(p.baseUrl),
    apiKey: String(p.apiKey || "").trim(),
    model: String(p.model || "").trim(),
    active: p.active !== false,
  };
}

function envProviders() {
  try {
    const list = JSON.parse(env("PROVIDERS_JSON") || "[]");
    if (Array.isArray(list) && list.length) return list.map(normProvider);
  } catch { /* abaikan */ }
  const key = env("BANGUNWEB_API_KEY");
  if (!key) return [];
  return [normProvider({ id: "env-default", label: "ENV default", baseUrl: env("BANGUNWEB_BASE_URL") || "https://router.bangunweb.com/v1", apiKey: key })];
}

export async function loadConfig() {
  let cfg = null;
  try { cfg = await store().get("config", { type: "json" }); } catch { /* abaikan */ }
  const providers = Array.isArray(cfg?.providers) ? cfg.providers.map(normProvider) : [];
  const usable = providers.filter((p) => p.active && p.baseUrl && p.apiKey);
  return {
    providers,
    imageModel: cfg?.imageModel || env("IMAGE_MODEL") || "",
    videoModel: cfg?.videoModel || env("VIDEO_MODEL") || "",
    // Fallback ke Environment Variables bila Blobs kosong / semua nonaktif.
    active: usable.length ? usable : envProviders(),
    source: usable.length ? "blobs" : "env",
  };
}

export async function saveConfig({ providers, imageModel, videoModel }) {
  const old = await loadConfig();
  const byId = new Map(old.providers.map((p) => [p.id, p]));
  const list = (Array.isArray(providers) ? providers : []).slice(0, 50).map((p) => {
    const n = normProvider(p);
    if (!n.apiKey && byId.has(n.id)) n.apiKey = byId.get(n.id).apiKey; // kosong = pertahankan kunci lama
    return n;
  });
  await store().setJSON("config", { providers: list, imageModel: String(imageModel || "").trim(), videoModel: String(videoModel || "").trim(), updatedAt: Date.now() });
  return loadConfig();
}

export const mask = (k) => (k ? (k.length > 10 ? k.slice(0, 6) + "…" + k.slice(-4) : "••••") : "");

// ------------------------------------------------------------------ fallback berurutan
const RETRY = new Set([401, 402, 403, 404, 408, 409, 425, 429]);
export const retryable = (status, text = "") =>
  RETRY.has(status) || status >= 500 || ((status === 400 || status === 422) && /model|not.?(found|exist|support|available)|quota|credit|balance|key/i.test(text));

/**
 * Jalankan `attempt(provider)` dari prioritas teratas ke bawah. `attempt` mengembalikan Response.
 * Response yang retryable akan dilewati ke provider berikutnya.
 */
export async function withFallback(providers, attempt, signal) {
  const errors = [];
  for (let i = 0; i < providers.length; i++) {
    const p = providers[i];
    if (signal?.aborted) break;
    let res;
    try {
      res = await attempt(p);
    } catch (e) {
      if (e?.name === "AbortError" && signal?.aborted) throw e;
      errors.push({ provider: p.label || "#" + (i + 1), status: 0, message: String(e?.message || e).slice(0, 200) });
      continue;
    }
    if (res.ok) return { res, provider: p, index: i, errors };
    const text = await res.text().catch(() => "");
    if (retryable(res.status, text) && i < providers.length - 1) {
      errors.push({ provider: p.label || "#" + (i + 1), status: res.status, message: errMsg(text) });
      continue;
    }
    errors.push({ provider: p.label || "#" + (i + 1), status: res.status, message: errMsg(text) });
    return { res: null, status: res.status, text, provider: p, index: i, errors };
  }
  return { res: null, status: 502, errors };
}

export function errMsg(text) {
  try {
    const j = JSON.parse(text);
    const e = j.error ?? j;
    return String(typeof e === "string" ? e : e.message || e.detail || JSON.stringify(e)).slice(0, 300);
  } catch {
    return String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
  }
}

export function fallbackError(r) {
  const tried = r.errors.map((e) => `${e.provider}: ${e.status || "network"} ${e.message}`.trim()).join(" | ");
  const status = r.status && r.status !== 502 ? r.status : 502;
  return fail(status, r.errors.length ? "Semua provider gagal. " + tried : "Belum ada provider aktif. Admin perlu menambahkan provider di /admin.html.", { tried: r.errors });
}

export const auth = (p) => ({ Authorization: "Bearer " + p.apiKey });

// ------------------------------------------------------------------ token admin (HMAC)
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function hmac(data) {
  const secret = env("ADMIN_SESSION_SECRET") || "dz:" + env("ADMIN_USER") + ":" + env("ADMIN_PASSWORD");
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}
async function safeEqual(a, b) {
  const [x, y] = await Promise.all([hmac("cmp:" + a), hmac("cmp:" + b)]);
  return x === y;
}
export const adminConfigured = () => !!(env("ADMIN_USER") && env("ADMIN_PASSWORD"));
export async function checkLogin(user, pass) {
  if (!adminConfigured()) return false;
  const [a, b] = await Promise.all([safeEqual(String(user || ""), env("ADMIN_USER")), safeEqual(String(pass || ""), env("ADMIN_PASSWORD"))]);
  return a && b;
}
export async function issueToken(hours = 12) {
  const payload = b64u(enc.encode(JSON.stringify({ u: env("ADMIN_USER"), exp: Date.now() + hours * 36e5 })));
  return payload + "." + (await hmac(payload));
}
export async function verifyToken(req) {
  if (!adminConfigured()) return false;
  const t = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const [payload, sig] = t.split(".");
  if (!payload || !sig || (await hmac(payload)) !== sig) return false;
  try {
    const j = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return j.exp > Date.now() && j.u === env("ADMIN_USER");
  } catch {
    return false;
  }
}
