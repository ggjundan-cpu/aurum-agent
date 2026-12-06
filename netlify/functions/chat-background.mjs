import { getStore } from "@netlify/blobs";
import { SYSTEM, MODE } from "../lib/prompt.mjs";

const URL_AI = "https://bansos.gratis/v1/chat/completions";
const MODELS = ["claude-opus-5.5","claude-fable-5.2","gpt-6.2-astra","gpt-6.2-sol","gemini-4-carbon","kimi-k3.1-pro","glm-5.4","qwen4-max","deepseek-v4.1-flash-1017"];
const RETRY = [0, 429, 500, 502, 503, 504];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(key, model, messages) {
  try {
    const r = await fetch(URL_AI, {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages }),
      signal: AbortSignal.timeout(240000),
    });
    if (r.ok) return { ok: true, text: (await r.json()).choices[0].message.content };
    return { ok: false, status: r.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

export default async (req) => {
  const store = getStore({ name: "jobs", consistency: "strong" });
  let b;
  try { b = await req.json(); } catch { return; }
  const id = String(b.id || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40);
  if (!id) return;
  const put = (o) => store.setJSON(id, { ...o, t: Date.now() });

  const keys = [process.env.AI_KEY_1, process.env.AI_KEY_2].filter(Boolean);
  if (!keys.length) return put({ status: "error", error: "API key belum diatur di Netlify." });

  const model = MODELS.includes(b.model) ? b.model : "kimi-k3.1-pro";
  const mode = b.mode === "deep" ? "deep" : "fast";
  let pin = Number.isInteger(b.pin) && keys[b.pin] ? b.pin : null;
  const base = [{ role: "system", content: SYSTEM + "\n" + MODE[mode] }, ...(b.messages || []).slice(-20)];

  // Proyek yang sudah berjalan (pin ada) TIDAK pernah pindah akun. Hanya retry di akun yang sama.
  // Pindah akun hanya boleh di awal, sebelum ada panggilan yang berhasil.
  async function ask(messages, stage, step) {
    if (pin !== null) {
      for (let i = 0; i < 5; i++) {
        await put({ status: "working", step, stage: `${stage} (akun ${pin + 1}, percobaan ${i + 1})`, detail: `akun ${pin + 1}, percobaan ${i + 1}`, pin });
        const r = await call(keys[pin], model, messages);
        if (r.ok) return r.text;
        if (!RETRY.includes(r.status)) throw new Error("Error API " + r.status);
        await sleep(6000 * (i + 1));
      }
      throw new Error(`Server AI sedang penuh. Proyek tetap di akun ${pin + 1}, coba kirim lagi sebentar lagi.`);
    }
    for (let round = 0; round < 4; round++) {
      for (let k = 0; k < keys.length; k++) {
        await put({ status: "working", step, stage: `${stage} (mencoba akun ${k + 1})`, detail: round ? `mencoba akun ${k + 1}, percobaan ${round + 1}` : `mencoba akun ${k + 1}`, pin: null });
        const r = await call(keys[k], model, messages);
        if (r.ok) { pin = k; return r.text; }
      }
      await sleep(8000 * (round + 1));
    }
    throw new Error("Semua akun sedang penuh untuk model ini. Coba model lain atau tunggu beberapa menit.");
  }

  try {
    await put({ status: "working", step: "write", stage: "Memahami permintaan", detail: "Memahami permintaan", pin });
    let text = await ask(base, "Menyusun jawaban", "write");
    if (mode === "deep") {
      text = await ask(
        [...base, { role: "assistant", content: text },
          { role: "user", content: "Audit jawabanmu: cari kekeliruan, hal yang kurang, dan ide yang bisa ditingkatkan. Tulis versi final yang lebih baik tanpa menyebut proses audit ini." }],
        "Mengaudit dan menyempurnakan", "audit");
    }
    await put({ status: "done", text, pin, model });
  } catch (e) {
    await put({ status: "error", error: String(e.message || e), pin });
  }
};
