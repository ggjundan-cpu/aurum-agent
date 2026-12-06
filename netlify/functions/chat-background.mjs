import { getStore } from "@netlify/blobs";
import { SYSTEM, MODE, INTENT_HINT } from "../lib/prompt.mjs";
import { MODELS, DEFAULT_MODEL, customKeys, callCustom, callGateway } from "../lib/ai.mjs";

const RETRY = [0, 408, 429, 500, 502, 503, 504, 529];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Tebak jenis pekerjaan dari pesan terakhir pengguna, supaya proses AI bisa ditampilkan dengan jelas.
const INTENTS = [
  { k: "fix", re: /\b(error|bug|eror|perbaiki|benerin|fix|gagal|crash|rusak|tidak jalan|ga jalan|gak jalan|nggak jalan)\b/i,
    title: "Sedang memperbaiki masalah", main: "Melacak penyebab dan menyusun perbaikan" },
  { k: "build", re: /\b(buat|buatkan|bikin|bikinin|membuat|kode|code|coding|html|script|apk|aplikasi|app|game|website|web|landing|fitur|tambah|tambahkan|lanjut|kerjakan|gas)\b/i,
    title: "Sedang membuat aplikasi", main: "Merancang dan menulis kode" },
  { k: "analyze", re: /\b(analisis|analisa|analisi|bandingkan|banding|review|evaluasi|cek|periksa|kenapa|mengapa|jelaskan|apa bedanya)\b/i,
    title: "Sedang menganalisis", main: "Menganalisis secara mendalam" },
  { k: "plan", re: /\b(rencana|desain|design|konsep|ide|alur|cerita|karakter|skema|struktur|fitur apa)\b/i,
    title: "Sedang merancang konsep", main: "Menyusun konsep dan rencana" },
];
const CHAT = { k: "chat", title: "Sedang menyusun jawaban", main: "Menyusun jawaban" };
const LABEL = { fix: "perbaikan masalah", build: "pembuatan aplikasi", analyze: "analisis", plan: "perancangan konsep", chat: "percakapan" };

export default async (req) => {
  const store = getStore({ name: "jobs", consistency: "strong" });
  let b;
  try { b = await req.json(); } catch { return; }
  const id = String(b.id || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40);
  if (!id) return;

  const model = MODELS.includes(b.model) ? b.model : DEFAULT_MODEL;
  const mode = b.mode === "deep" ? "deep" : "fast";
  const keys = customKeys();
  const provider = keys.length ? "custom" : "gateway";
  let pin = provider === "custom" && Number.isInteger(b.pin) && keys[b.pin] ? b.pin : null;

  const history = (Array.isArray(b.messages) ? b.messages : [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-20)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 60000) }));
  if (!history.length) return;

  const last = [...history].reverse().find((m) => m.role === "user")?.content || "";
  const intent = INTENTS.find((i) => i.re.test(last)) || CHAT;

  // Status pekerjaan yang dibaca browser setiap beberapa detik
  const job = {
    status: "working",
    title: intent.title,
    intent: intent.k,
    model,
    mode,
    startedAt: Date.now(),
    pin,
    steps: [
      { label: "Memahami permintaan", state: "run" },
      { label: "Menyiapkan konteks", state: "wait" },
      { label: intent.main, state: "wait" },
      ...(mode === "deep" ? [{ label: "Mengaudit dan menyempurnakan", state: "wait" }] : []),
      { label: "Memeriksa dan merapikan hasil", state: "wait" },
    ],
  };
  const save = () => store.setJSON(id, { ...job, t: Date.now() });
  const step = async (i, state, detail) => {
    job.steps[i].state = state;
    if (detail !== undefined) job.steps[i].detail = detail;
    if (state === "done" && job.steps[i + 1] && job.steps[i + 1].state === "wait") job.steps[i + 1].state = "run";
    await save();
  };

  await step(0, "done", "Jenis tugas: " + LABEL[intent.k]);
  await sleep(350);
  const ctx = history.length - 1;
  await step(1, "done", `${ctx ? ctx + " pesan sebelumnya dibaca" : "Percakapan baru"} · mode ${mode === "deep" ? "Deep" : "Fast"} · model ${model}`);

  const base = [
    { role: "system", content: `${SYSTEM}\n${MODE[mode]}\n${INTENT_HINT[intent.k] || ""}` },
    ...history,
  ];

  // Provider sendiri: proyek yang sudah berjalan (pin ada) TIDAK pernah pindah akun, hanya retry di akun yang sama.
  // Pindah akun hanya boleh di awal, sebelum ada panggilan yang berhasil.
  async function ask(messages, i) {
    if (provider === "gateway") {
      for (let t = 0; t < 4; t++) {
        job.steps[i].detail = `Model ${model}${t ? ` · percobaan ulang ${t + 1}` : ""}`;
        await save();
        const r = await callGateway(model, messages);
        if (r.ok) return r.text;
        if (!RETRY.includes(r.status)) throw new Error(`Model ${model} menolak permintaan (kode ${r.status}). Coba pilih model lain.`);
        await sleep(5000 * (t + 1));
      }
      throw new Error("Server AI sedang sibuk. Tunggu sebentar lalu kirim lagi, atau pilih model lain.");
    }
    if (pin !== null) {
      for (let t = 0; t < 5; t++) {
        job.steps[i].detail = `Model ${model} · akun ${pin + 1} · percobaan ${t + 1}`;
        job.pin = pin;
        await save();
        const r = await callCustom(keys[pin], model, messages);
        if (r.ok) return r.text;
        if (!RETRY.includes(r.status)) throw new Error("Error API " + r.status);
        await sleep(6000 * (t + 1));
      }
      throw new Error(`Server AI sedang penuh. Proyek tetap di akun ${pin + 1}, coba kirim lagi sebentar lagi.`);
    }
    for (let round = 0; round < 4; round++) {
      for (let k = 0; k < keys.length; k++) {
        job.steps[i].detail = `Model ${model} · mencoba akun ${k + 1}`;
        await save();
        const r = await callCustom(keys[k], model, messages);
        if (r.ok) { pin = k; job.pin = k; return r.text; }
      }
      await sleep(8000 * (round + 1));
    }
    throw new Error("Semua akun sedang penuh untuk model ini. Coba model lain atau tunggu beberapa menit.");
  }

  let cur = 2;
  try {
    const t0 = Date.now();
    let text = await ask(base, cur);
    await step(cur, "done", `Selesai dalam ${Math.round((Date.now() - t0) / 1000)} detik`);
    cur++;
    if (mode === "deep") {
      const t1 = Date.now();
      text = await ask(
        [...base, { role: "assistant", content: text },
          { role: "user", content: "Audit jawabanmu: cari kekeliruan, hal yang kurang, dan ide yang bisa ditingkatkan. Kalau ada kode, pastikan lengkap dan bisa langsung dijalankan. Tulis versi final yang lebih baik tanpa menyebut proses audit ini." }],
        cur);
      await step(cur, "done", `Disempurnakan dalam ${Math.round((Date.now() - t1) / 1000)} detik`);
      cur++;
    }
    const blocks = (text.match(/```/g) || []).length >> 1;
    const words = text.split(/\s+/).filter(Boolean).length;
    job.steps[cur].state = "done";
    job.steps[cur].detail = `${words} kata${blocks ? ` · ${blocks} blok kode` : ""}`;
    Object.assign(job, { status: "done", text, pin, endedAt: Date.now() });
    await save();
  } catch (e) {
    if (job.steps[cur]) job.steps[cur].state = "fail";
    Object.assign(job, { status: "error", error: String(e.message || e), pin, endedAt: Date.now() });
    await save();
  }
};
