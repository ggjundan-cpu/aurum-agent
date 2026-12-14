// Daftar model publik (tanpa key): gabungan model terdeteksi milik entry aktif + model dari /models provider pertama yang merespons.
import { activeProviders, fetchWithTimeout, json } from "../lib/core.mjs";

let cache = null;

function kindOf(m) {
  const k = m.bangunweb && m.bangunweb.kind;
  if (k) {
    const s = String(k).toLowerCase();
    return s.includes("video") ? "video" : s.includes("audio") || s.includes("music") ? "audio" : s.includes("image") ? "image" : "text";
  }
  const out = ((m.architecture && m.architecture.output_modalities) || []).map(String);
  if (out.length && !out.includes("text")) {
    if (out.includes("video")) return "video";
    if (out.includes("audio")) return "audio";
    if (out.includes("image")) return "image";
  }
  const id = String(m.id).toLowerCase();
  if (/(sora|veo|kling|video|runway|luma|hailuo|wan-?2|seedance)/.test(id)) return "video";
  if (/(suno|music|udio|lyria|tts|audio|song|elevenlabs)/.test(id)) return "audio";
  if (/(dall-?e|gpt-image|imagen|flux|stable-?diffusion|sdxl|midjourney|image|seedream|recraft)/.test(id)) return "image";
  return "text";
}

export default async () => {
  if (cache && Date.now() - cache.t < 2 * 60 * 1000) return json(200, cache.data);
  const providers = await activeProviders();
  if (!providers.length) return json(200, { models: [], pinned: [], error: "Belum ada provider aktif." });
  const map = new Map();
  const add = (m) => {
    if (!m || !m.id || map.has(String(m.id))) return;
    map.set(String(m.id), { id: String(m.id), name: String(m.display_name || m.name || ""), kind: kindOf(m) });
  };
  for (const p of providers) for (const id of p.models || []) add({ id });
  let lastErr = "";
  const live = providers.find((p) => !(p.models && p.models.length && p.modelsSource === "api")) || null;
  if (live || map.size === 0) {
    for (const p of providers) {
      try {
        const r = await fetchWithTimeout(p.baseUrl + "/models", { headers: { Authorization: "Bearer " + p.apiKey } }, 10000);
        if (!r.ok) { lastErr = "HTTP " + r.status; continue; }
        const j = await r.json();
        (j.data || j.models || []).forEach(add);
        break;
      } catch (e) {
        lastErr = e && e.message ? e.message : "network error";
      }
    }
  }
  const pinned = [...new Set(providers.map((x) => x.model).filter(Boolean))];
  pinned.forEach((id) => add({ id }));
  const data = { models: [...map.values()], pinned, error: map.size ? undefined : lastErr || "Model tidak ditemukan." };
  cache = { t: Date.now(), data };
  return json(200, data);
};

export const config = { path: "/api/models" };
