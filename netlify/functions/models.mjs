// Daftar model dari entry provider aktif pertama yang merespons (dengan fallback berurutan).
import { activeProviders, fetchWithTimeout, json, shouldFallback } from "../lib/core.mjs";

let cache = null;

function kindOf(m) {
  const k = m.bangunweb && m.bangunweb.kind;
  if (k) return String(k).toLowerCase().includes("video") ? "video" : String(k).toLowerCase().includes("audio") || String(k).toLowerCase().includes("music") ? "audio" : String(k).toLowerCase().includes("image") ? "image" : "text";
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
  if (cache && Date.now() - cache.t < 5 * 60 * 1000) return json(200, cache.data);
  const providers = await activeProviders();
  let lastErr = "Belum ada provider aktif.";
  for (const p of providers) {
    try {
      const r = await fetchWithTimeout(p.baseUrl + "/models", { headers: { Authorization: "Bearer " + p.apiKey } }, 12000);
      if (!r.ok) {
        lastErr = "HTTP " + r.status;
        if (shouldFallback(r.status) || r.status === 404) continue;
        break;
      }
      const j = await r.json();
      const list = (j.data || j.models || [])
        .filter((m) => m && m.id)
        .map((m) => ({ id: String(m.id), name: String(m.display_name || m.name || ""), kind: kindOf(m) }));
      const pinned = providers.map((x) => x.model).filter(Boolean);
      const data = { models: list, pinned: [...new Set(pinned)] };
      cache = { t: Date.now(), data };
      return json(200, data);
    } catch (e) {
      lastErr = e && e.message ? e.message : "network error";
    }
  }
  return json(200, { models: [], pinned: [], error: lastErr });
};

export const config = { path: "/api/models" };
