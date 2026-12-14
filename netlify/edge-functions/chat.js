// Proxy streaming ke router AI. API key disimpan sebagai environment variable
// (BANGUNWEB_API_KEY) sehingga tidak pernah ikut terkirim ke browser.
// Berjalan di edge agar stream panjang tidak terpotong batas waktu fungsi biasa.

const DEFAULT_BASE = "https://router.bangunweb.com/v1";

const json = (status, error) =>
  new Response(JSON.stringify({ error: { message: error } }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

export default async (req) => {
  if (req.method !== "POST") return json(405, "Gunakan metode POST.");

  const key = Netlify.env.get("BANGUNWEB_API_KEY");
  if (!key) return json(500, "API key server belum diatur. Isi API Key sendiri di Pengaturan, atau minta admin mengatur BANGUNWEB_API_KEY.");

  const base = (Netlify.env.get("BANGUNWEB_BASE_URL") || DEFAULT_BASE).replace(/\/+$/, "");

  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, "Body permintaan bukan JSON yang valid.");
  }
  if (!body || !Array.isArray(body.messages)) return json(400, "Field messages wajib berupa array.");

  let upstream;
  try {
    upstream = await fetch(base + "/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal: req.signal,
    });
  } catch (e) {
    return json(502, "Gagal menghubungi server AI: " + (e && e.message ? e.message : String(e)));
  }

  const headers = new Headers();
  headers.set("content-type", upstream.headers.get("content-type") || "text/event-stream");
  headers.set("cache-control", "no-cache, no-transform");
  for (const h of ["x-bwr-model", "x-bwr-request-id", "retry-after"]) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
};

export const config = { path: "/api/chat" };
