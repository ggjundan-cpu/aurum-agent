import { getStore } from "@netlify/blobs";
import { left, ipOf, LIMIT } from "../lib/quota.mjs";

export default async (req) => {
  const id = (new URL(req.url).searchParams.get("id") || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40);
  if (!id) return Response.json({ ok: true, left: await left(ipOf(req)), limit: LIMIT });
  const v = await getStore({ name: "jobs", consistency: "strong" }).get(id, { type: "json" });
  return Response.json(v || { status: "waiting" });
};

export const config = { path: "/api/result" };
