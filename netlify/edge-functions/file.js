// Menyajikan file media hasil generate dari Netlify Blobs (mendukung Range untuk seek video/audio).
import { EXT_MIME, mediaStore } from "../lib/core.mjs";

export default async (req) => {
  const url = new URL(req.url);
  const key = decodeURIComponent(url.pathname.replace(/^\/api\/file\//, ""));
  if (!/^gen\/[\w-]+\.[a-z0-9]{2,5}$/.test(key)) return new Response("Not found", { status: 404 });
  const buf = await mediaStore().get(key, { type: "arrayBuffer" });
  if (!buf) return new Response("Not found", { status: 404 });
  const ext = key.split(".").pop();
  const type = EXT_MIME[ext] || "application/octet-stream";
  const total = buf.byteLength;
  const headers = {
    "content-type": type,
    "accept-ranges": "bytes",
    "cache-control": "public, max-age=31536000, immutable",
    "content-disposition": `inline; filename="dazxneltraz-${key.slice(4)}"`,
  };
  const range = req.headers.get("range");
  const m = range && range.match(/bytes=(\d*)-(\d*)/);
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
    if (start >= total || start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${total}` } });
    return new Response(buf.slice(start, end + 1), {
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${total}`, "content-length": String(end - start + 1) },
    });
  }
  return new Response(buf, { status: 200, headers: { ...headers, "content-length": String(total) } });
};

export const config = { path: "/api/file/*" };
