// API admin: login (ADMIN_USER/ADMIN_PASSWORD dari env) dan CRUD daftar provider di Netlify Blobs.
import {
  adminConfigured,
  checkCredentials,
  detectModels,
  envProviders,
  issueToken,
  json,
  jsonError,
  normalizeProvider,
  readStoredProviders,
  verifyToken,
  writeStoredProviders,
} from "../lib/core.mjs";

const mask = (k) => (!k ? "" : k.length <= 8 ? "••••" : k.slice(0, 4) + "••••" + k.slice(-4));
const publicView = (p) => ({ id: p.id, label: p.label, baseUrl: p.baseUrl, model: p.model, models: p.models || [], modelsSource: p.modelsSource || "", active: p.active, source: p.source || "blobs", apiKeyMasked: mask(p.apiKey), hasKey: !!p.apiKey });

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

  if ((action === "test" || action === "detect") && req.method === "POST") {
    let b = {};
    try { b = await req.json(); } catch { /* kosong */ }
    let p = null;
    if (b.id) {
      const { providers } = await readStoredProviders();
      p = providers.find((x) => x.id === b.id) || envProviders().find((x) => x.id === b.id) || null;
    }
    const baseUrl = String(b.baseUrl || (p && p.baseUrl) || "").trim().replace(/\/+$/, "");
    const apiKey = String(b.apiKey || (p && p.apiKey) || "").trim();
    if (!baseUrl || !apiKey) return jsonError(400, "Base URL dan API key dibutuhkan untuk mendeteksi model.");
    try {
      const u = new URL(baseUrl);
      if (!/^https?:$/.test(u.protocol)) throw new Error();
    } catch {
      return jsonError(400, "Base URL tidak valid.");
    }
    const r = await detectModels(baseUrl, apiKey);
    return json(200, {
      ok: r.ok,
      status: r.status,
      ms: r.ms,
      source: r.source,
      models: r.models,
      count: r.models.length,
      message: r.message || (r.source === "api" ? `Terhubung. ${r.models.length} model terdeteksi.` : ""),
    });
  }

  return jsonError(404, "Aksi admin tidak dikenal.");
};

export const config = { path: ["/api/admin/login", "/api/admin/providers", "/api/admin/test", "/api/admin/detect"] };
