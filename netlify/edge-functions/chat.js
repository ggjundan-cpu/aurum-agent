// Proxy streaming chat: injeksi system prompt wajib + auto-fallback/rotasi antar entry provider.
// Berjalan di edge agar stream panjang tidak terpotong batas waktu fungsi biasa.
import {
  activeProviders,
  isModelError,
  modelFor,
  buildSystemMessages,
  errMessage,
  fetchWithTimeout,
  jsonError,
  providerName,
  shouldFallback,
} from "../lib/core.mjs";

const HEADER_TIMEOUT_MS = 35000;

export default async (req) => {
  if (req.method !== "POST") return jsonError(405, "Gunakan metode POST.");

  let body;
  try {
    body = await req.json();
  } catch {
    return jsonError(400, "Body permintaan bukan JSON yang valid.");
  }
  if (!body || !Array.isArray(body.messages)) return jsonError(400, "Field messages wajib berupa array.");

  const providers = await activeProviders();
  if (!providers.length) {
    return jsonError(503, "Belum ada Base URL & API key aktif. Admin perlu menambahkannya di /admin.html.");
  }

  const deep = !!body.deep;
  const requested = String(body.model || "").trim();
  const base = {
    model: requested,
    messages: buildSystemMessages(body.messages, deep),
    stream: body.stream !== false,
  };
  for (const k of ["temperature", "top_p", "max_tokens"]) if (body[k] != null) base[k] = body[k];
  if (deep) base.reasoning_effort = "high";

  const failures = [];
  let last = null;

  for (let i = 0; i < providers.length; i++) {
    const p = providers[i];
    const payload = { ...base, model: modelFor(p, requested) };
    let note = "";
    const call = () =>
      fetchWithTimeout(
        p.baseUrl + "/chat/completions",
        {
          method: "POST",
          headers: { Authorization: "Bearer " + p.apiKey, "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify(payload),
        },
        HEADER_TIMEOUT_MS,
        req.signal
      );

    let res;
    try {
      res = await call();
      if (!res.ok && payload.reasoning_effort && (res.status === 400 || res.status === 422)) {
        const t = await res.text();
        if (/reasoning|effort|unknown|unrecognized|unsupported|extra/i.test(t)) {
          delete payload.reasoning_effort;
          note = "no-reasoning-param";
          res = await call();
        } else {
          res = new Response(t, { status: res.status, headers: res.headers });
        }
      }
    } catch (e) {
      if (req.signal.aborted) return new Response(null, { status: 499 });
      failures.push(`${providerName(p, i)}: ${e && e.message ? e.message : "network error"}`);
      continue;
    }

    if (!res.ok && i < providers.length - 1) {
      const t = await res.text().catch(() => "");
      if (!shouldFallback(res.status) && !isModelError(res.status, t)) {
        const h = { "x-dz-provider": encodeURIComponent(providerName(p, i)), "x-dz-model": encodeURIComponent(payload.model) };
        return jsonError(res.status, errMessage(t) || `HTTP ${res.status}`, h);
      }
      failures.push(`${providerName(p, i)}: HTTP ${res.status} ${errMessage(t)}`.trim());
      last = { status: res.status, text: t, headers: res.headers };
      continue;
    }

    const headers = new Headers();
    headers.set("content-type", res.headers.get("content-type") || "text/event-stream");
    headers.set("cache-control", "no-cache, no-transform");
    headers.set("x-dz-provider", encodeURIComponent(providerName(p, i)));
    headers.set("x-dz-model", encodeURIComponent(payload.model));
    if (failures.length) headers.set("x-dz-fallback", String(failures.length));
    if (note) headers.set("x-dz-note", note);
    const ra = res.headers.get("retry-after");
    if (ra) headers.set("retry-after", ra);
    if (!res.ok) {
      const t = await res.text().catch(() => "");
      const msg = errMessage(t) + (failures.length ? ` (setelah fallback: ${failures.join(" | ")})` : "");
      headers.delete("content-type");
      headers.delete("cache-control");
      return jsonError(res.status, msg, Object.fromEntries(headers));
    }
    return new Response(res.body, { status: res.status, headers });
  }

  const status = last ? last.status : 502;
  return jsonError(status, "Semua entry provider gagal. " + failures.join(" | "), last && last.headers.get("retry-after") ? { "retry-after": last.headers.get("retry-after") } : {});
};

export const config = { path: "/api/chat" };
