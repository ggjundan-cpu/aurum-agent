import { getStore } from "@netlify/blobs";

export const LIMIT = 3;
const day = () => new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10); // tanggal WIB
const key = (ip) => `${day()}/${String(ip || "x").replace(/[^a-zA-Z0-9:.]/g, "_")}`;
const store = () => getStore({ name: "quota", consistency: "strong" });

export const ipOf = (req) =>
  req.headers.get("x-nf-client-connection-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();

export async function left(ip) {
  const v = await store().get(key(ip), { type: "json" });
  return Math.max(0, LIMIT - (v?.used || 0));
}

// Panggil HANYA setelah APK terverifikasi berhasil dibuat dan siap diunduh.
export async function consume(ip) {
  const s = store(), k = key(ip);
  const v = await s.get(k, { type: "json" });
  const used = (v?.used || 0) + 1;
  await s.setJSON(k, { used });
  return Math.max(0, LIMIT - used);
}
