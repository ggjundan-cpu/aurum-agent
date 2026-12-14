// API admin: login + CRUD provider berprioritas (disimpan di Netlify Blobs).
import { adminConfigured, auth, checkLogin, errMsg, fail, issueToken, json, loadConfig, mask, saveConfig, trimBase, verifyToken } from "../lib/core.mjs";

const view = (cfg) => ({
  source: cfg.source,
  imageModel: cfg.imageModel,
  videoModel: cfg.videoModel,
  providers: cfg.providers.map((p) => ({ ...p, apiKey: "", keyMask: mask(p.apiKey), hasKey: !!p.apiKey })),
  envFallback: cfg.source === "env" ? cfg.active.map((p) => ({ label: p.label, baseUrl: p.baseUrl, keyMask: mask(p.apiKey) })) : [],
});

export default async (req) => {
  const action = new URL(req.url).pathname.split("/").pop();

  if (action === "login") {
    if (req.method !== "POST") return fail(405, "Gunakan POST.");
    if (!adminConfigured()) return fail(503, "ADMIN_USER / ADMIN_PASSWORD belum diatur di Environment Variables.");
    const { username, password } = await req.json().catch(() => ({}));
    if (!(await checkLogin(username, password))) {
      await new Promise((r) => setTimeout(r, 700));
      return fail(401, "Username atau password salah.");
    }
    return json(200, { token: await issueToken() });
  }

  if (!(await verifyToken(req))) return fail(401, "Sesi admin tidak valid atau kedaluwarsa. Silakan login ulang.");

  if (action === "config") {
    if (req.method === "GET") return json(200, view(await loadConfig()));
    if (req.method === "PUT") {
      const body = await req.json().catch(() => null);
      if (!body || !Array.isArray(body.providers)) return fail(400, "Field providers wajib berupa array.");
      for (const p of body.providers) {
        try { if (!/^https?:$/.test(new URL(trimBase(p.baseUrl)).protocol)) throw 0; } catch { return fail(400, `Base URL tidak valid: ${p.baseUrl || "(kosong)"}`); }
      }
      return json(200, view(await saveConfig(body)));
    }
    return fail(405, "Metode tidak didukung.");
  }

  if (action === "test" && req.method === "POST") {
    const { id, baseUrl, apiKey } = await req.json().catch(() => ({}));
    const cfg = await loadConfig();
    const saved = cfg.providers.find((p) => p.id === id);
    const p = { baseUrl: trimBase(baseUrl || saved?.baseUrl), apiKey: apiKey || saved?.apiKey || "" };
    if (!p.baseUrl || !p.apiKey) return fail(400, "Base URL dan API key wajib ada.");
    const t0 = Date.now();
    try {
      const r = await fetch(p.baseUrl + "/models", { headers: auth(p), signal: AbortSignal.timeout(15000) });
      const text = await r.text();
      let count = 0;
      try { const j = JSON.parse(text); count = (j.data || j.models || []).length; } catch { /* abaikan */ }
      return json(200, { ok: r.ok, status: r.status, ms: Date.now() - t0, models: count, message: r.ok ? "" : errMsg(text) });
    } catch (e) {
      return json(200, { ok: false, status: 0, ms: Date.now() - t0, message: String(e?.message || e) });
    }
  }

  return fail(404, "Endpoint admin tidak dikenal.");
};

export const config = { path: ["/api/admin/login", "/api/admin/config", "/api/admin/test"] };
