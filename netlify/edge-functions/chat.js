// Proxy streaming chat dengan auto-fallback multi-provider berprioritas.
// Berjalan di edge agar stream panjang tidak terpotong batas waktu fungsi biasa.
import { auth, fail, fallbackError, loadConfig, systemPrompt, withFallback } from "../lib/core.mjs";

const PASS = ["temperature", "top_p", "max_tokens", "presence_penalty", "frequency_penalty", "stop"];

export default async (req) => {
  if (req.method !== "POST") return fail(405, "Gunakan metode POST.");
  let body;
  try { body = await req.json(); } catch { return fail(400, "Body permintaan bukan JSON yang valid."); }
  if (!body || !Array.isArray(body.messages)) return fail(400, "Field messages wajib berupa array.");

  const cfg = await loadConfig();
  if (!cfg.active.length) return fail(503, "Belum ada provider aktif. Admin perlu menambahkan provider di /admin.html.");

  const thinking = !!body.thinking;
  const custom = body.messages.filter((m) => m && m.role === "system").map((m) => (typeof m.content === "string" ? m.content : "")).join("\n").trim();
  const messages = [
    { role: "system", content: systemPrompt({ thinking, custom }) },
    ...body.messages.filter((m) => m && (m.role === "user" || m.role === "assistant")),
  ];
  const base = { messages, stream: body.stream !== false };
  for (const k of PASS) if (body[k] !== undefined) base[k] = body[k];

  let note = "";
  const call = async (p) => {
    const payload = { ...base, model: p.model || body.model || "bw-swift" };
    if (thinking) payload.reasoning_effort = "high";
    const go = () =>
      fetch(p.baseUrl + "/chat/completions", {
        method: "POST",
        headers: { ...auth(p), "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify(payload),
        signal: req.signal,
      });
    let res = await go();
    // Model tidak menerima reasoning_effort → ulangi sekali tanpa parameter itu.
    if (!res.ok && payload.reasoning_effort && (res.status === 400 || res.status === 422)) {
      const t = await res.clone().text().catch(() => "");
      if (/reasoning|effort|unknown|unrecognized|unsupported|extra/i.test(t)) {
        delete payload.reasoning_effort;
        note = "no-reasoning-param";
        res = await go();
      }
    }
    return res;
  };

  let r;
  try { r = await withFallback(cfg.active, call, req.signal); } catch { return fail(499, "Permintaan dibatalkan."); }
  if (!r.res) return fallbackError(r);

  const up = r.res;
  const headers = new Headers({
    "content-type": up.headers.get("content-type") || "text/event-stream",
    "cache-control": "no-cache, no-transform",
    "x-dz-provider": encodeURIComponent(r.provider.label || "#" + (r.index + 1)),
    "x-dz-fallback": String(r.index),
  });
  if (note) headers.set("x-dz-note", note);
  if (r.provider.model) headers.set("x-dz-model", r.provider.model);
  return new Response(up.body, { status: up.status, headers });
};

export const config = { path: "/api/chat" };
