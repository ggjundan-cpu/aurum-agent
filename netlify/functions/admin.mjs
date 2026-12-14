// API admin: login (ADMIN_USER/ADMIN_PASSWORD dari env) dan CRUD daftar provider di Netlify Blobs.
import {
  adminConfigured,
  checkCredentials,
  envProviders,
  errMessage,
  fetchWithTimeout,
  issueToken,
  json,
  jsonError,
  normalizeProvider,
  readStoredProviders,
  verifyToken,
  writeStoredProviders,
} from "../lib/core.mjs";

const mask = (k) => (!k ? "" : k.length <= 8 ? "••••" : k.slice(0, 4) + "••••" + k.slice(-4));
const publicView = (p) => ({ id: p.id, label: p.label, baseUrl: p.baseUrl, model: p.model, active: p.active, apiKeyMasked: mask(p.apiKey), hasKey: !!p.apiKey });

export default async (req) => {
  const url = new URL(req.url);
  const action = url.pathname.replace(/^\/api\/admin\/?/, "").replace(/\/+$/, "");

  if (action === "login") {
    if (req.method !== "POST") return jsonError(405, "Gunakan POST.");
    if (!adminConfigured()) return jsonError(500, "ADMIN_USER dan ADMIN_PASSWORD belum diatur di Environment Variables.");
    let b = {};
    try { b = await req.json(); } catch { /* body kosong */ }
    if (!checkCredentials(String(b.username || ""), String(b.password || ""))) {
      await new Promise((r) => setTimeout(r, 600));
      return jsonError(401, "Username atau password salah.");
    }
    return json(200, { token: await issueToken() });
  }

  if (!(await verifyToken(req))) return jsonError(401, "Sesi admin tidak valid atau kedaluwarsa. Silakan login ulang.");

  if (action === "providers" && req.method === "GET") {
    const stored = await readStoredProviders();
    return json(200, {
      providers: stored.providers.map(publicView),
      envProviders: envProviders().map(publicView),
      storeOk: stored.ok,
      storeError: stored.ok ? undefined : stored.error,
    });
  }

  if (action === "providers" && req.method === "PUT") {
    let b;
    try { b = await req.json(); } catch { return jsonError(400, "Body bukan JSON yang valid."); }
    if (!b || !Array.isArray(b.providers)) return jsonError(400, "Field providers wajib berupa array.");
    if (b.providers.length > 500) return jsonError(400, "Maksimal 500 entry.");
    const { providers: old } = await readStoredProviders();
    const byId = new Map(old.map((p) => [p.id, p]));
    const next = [];
    for (const [i, raw] of b.providers.entries()) {
      const prev = raw && byId.get(String(raw.id || ""));
      const key = String((raw && raw.apiKey) || "").trim() || (prev ? prev.apiKey : "");
      const n = normalizeProvider({ ...raw, apiKey: key });
      if (!n) return jsonError(400, `Entry #${i + 1}: Base URL wajib diisi.`);
      try {
        const u = new URL(n.baseUrl);
        if (!/^https?:$/.test(u.protocol)) throw new Error();
      } catch {
        return jsonError(400, `Entry #${i + 1}: Base URL tidak valid.`);
      }
      if (!n.apiKey) return jsonError(400, `Entry #${i + 1}: API key wajib diisi.`);
      next.push(n);
    }
    await writeStoredProviders(next);
    return json(200, { providers: next.map(publicView) });
  }

  if (action === "test" && req.method === "POST") {
    let b = {};
    try { b = await req.json(); } catch { /* kosong */ }
    let p = null;
    if (b.id) {
      const { providers } = await readStoredProviders();
      p = providers.find((x) => x.id === b.id) || envProviders().find((x) => x.id === b.id) || null;
    }
    const baseUrl = String(b.baseUrl || (p && p.baseUrl) || "").replace(/\/+$/, "");
    const apiKey = String(b.apiKey || (p && p.apiKey) || "");
    if (!baseUrl || !apiKey) return jsonError(400, "Base URL dan API key dibutuhkan untuk tes.");
    const t0 = Date.now();
    try {
      const r = await fetchWithTimeout(baseUrl + "/models", { headers: { Authorization: "Bearer " + apiKey } }, 15000);
      const text = await r.text();
      let count = null;
      try { const j = JSON.parse(text); count = (j.data || j.models || []).length; } catch { /* bukan JSON */ }
      return json(200, { ok: r.ok, status: r.status, ms: Date.now() - t0, models: count, message: r.ok ? "Terhubung." : errMessage(text) });
    } catch (e) {
      return json(200, { ok: false, status: 0, ms: Date.now() - t0, message: e && e.message ? e.message : "network error" });
    }
  }

  return jsonError(404, "Aksi admin tidak dikenal.");
};

export const config = { path: ["/api/admin/login", "/api/admin/providers", "/api/admin/test"] };
