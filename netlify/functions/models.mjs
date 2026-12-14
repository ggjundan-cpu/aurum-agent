// Daftar model dari provider aktif pertama yang berhasil (dengan fallback).
import { auth, fallbackError, json, loadConfig, withFallback } from "../lib/core.mjs";

const kindOf = (m) => {
  const k = String(m?.bangunweb?.kind || m?.type || m?.kind || "").toLowerCase();
  const out = (m?.architecture?.output_modalities || m?.output_modalities || []).map(String);
  const id = String(m.id).toLowerCase();
  if (k.includes("video") || out.includes("video") || /video|sora|veo|kling|wan-|hailuo|seedance/.test(id)) return "video";
  if (k.includes("image") || (out.includes("image") && !out.includes("text")) || /dall-e|gpt-image|imagen|flux|stable-diffusion|sdxl|midjourney/.test(id)) return "image";
  return "text";
};

export default async () => {
  const cfg = await loadConfig();
  const r = await withFallback(cfg.active, (p) => fetch(p.baseUrl + "/models", { headers: auth(p), signal: AbortSignal.timeout(15000) }));
  if (!r.res) return fallbackError(r);
  const j = await r.res.json().catch(() => ({}));
  const list = (j.data || j.models || [])
    .filter((m) => m && m.id)
    .map((m) => ({ id: m.id, name: m.display_name || m.name || "", kind: kindOf(m) }));
  const forced = r.provider.model;
  return json(200, { data: list, forced: forced || "", imageModel: cfg.imageModel, videoModel: cfg.videoModel }, { "cache-control": "public, max-age=300" });
};

export const config = { path: "/api/models" };
