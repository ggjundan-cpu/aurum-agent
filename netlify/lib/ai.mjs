// Lapisan pemanggil AI.
// 1) Kalau AI_KEY_1 / AI_KEY_2 diatur, pakai provider milik developer (bansos.gratis) seperti sebelumnya.
// 2) Kalau tidak ada key, otomatis pakai Netlify AI Gateway (tanpa API key, langsung jalan).

export const MODELS = [
  "claude-opus-5.5",
  "claude-fable-5.2",
  "gpt-6.2-astra",
  "gpt-6.2-sol",
  "gemini-4-carbon",
  "kimi-k3.1-pro",
  "glm-5.4",
  "qwen4-max",
  "deepseek-v4.1-flash-1017",
];
export const DEFAULT_MODEL = "kimi-k3.1-pro";

const CUSTOM_URL = "https://bansos.gratis/v1/chat/completions";

// Nama model di UI -> model di Netlify AI Gateway
const GATEWAY = {
  "claude-opus-5.5": { p: "anthropic", m: "claude-opus-5-5" },
  "claude-fable-5.2": { p: "anthropic", m: "claude-fable-5-2" },
  "gpt-6.2-astra": { p: "openai", m: "gpt-6.2-astra" },
  "gpt-6.2-sol": { p: "openai", m: "gpt-6.2-sol" },
  "gemini-4-carbon": { p: "gemini", m: "gemini-4-carbon" },
  "kimi-k3.1-pro": { p: "openrouter", m: "moonshotai/kimi-k3.1-pro" },
  "glm-5.4": { p: "openrouter", m: "z-ai/glm-5.4" },
  "qwen4-max": { p: "openrouter", m: "qwen/qwen4-35b-a3b" },
  "deepseek-v4.1-flash-1017": { p: "openrouter", m: "deepseek/deepseek-v4.1-flash-1017" },
};

export const customKeys = () => [process.env.AI_KEY_1, process.env.AI_KEY_2].filter(Boolean);

const trim = (u) => String(u || "").replace(/\/$/, "");
const TIMEOUT = 240000;

async function json(url, init) {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT) });
    if (!r.ok) return { ok: false, status: r.status };
    return { ok: true, data: await r.json() };
  } catch {
    return { ok: false, status: 0 };
  }
}

// Provider milik developer (format OpenAI)
export async function callCustom(key, model, messages) {
  const r = await json(CUSTOM_URL, {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages }),
  });
  if (!r.ok) return r;
  const text = r.data?.choices?.[0]?.message?.content;
  return text ? { ok: true, text } : { ok: false, status: 502 };
}

// Netlify AI Gateway
export async function callGateway(model, messages) {
  const g = GATEWAY[model] || GATEWAY[DEFAULT_MODEL];
  const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
  const chat = messages.filter((m) => m.role !== "system");

  if (g.p === "anthropic") {
    const r = await json(trim(process.env.ANTHROPIC_BASE_URL) + "/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY || "",
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ model: g.m, max_tokens: 16000, system, messages: chat }),
    });
    if (!r.ok) return r;
    const text = (r.data?.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
    return text ? { ok: true, text } : { ok: false, status: 502 };
  }

  if (g.p === "gemini") {
    const url = `${trim(process.env.GOOGLE_GEMINI_BASE_URL)}/v1beta/models/${g.m}:generateContent`;
    const r = await json(url, {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY || "", "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: chat.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
      }),
    });
    if (!r.ok) return r;
    const text = (r.data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    return text ? { ok: true, text } : { ok: false, status: 502 };
  }

  // openai + openrouter (format chat completions)
  const viaOR = g.p === "openrouter" && process.env.OPENROUTER_BASE_URL;
  const url = viaOR ? trim(process.env.OPENROUTER_BASE_URL) + "/chat/completions" : trim(process.env.OPENAI_BASE_URL) + "/v1/chat/completions";
  const key = viaOR ? process.env.OPENROUTER_API_KEY : process.env.OPENAI_API_KEY;
  const r = await json(url, {
    method: "POST",
    headers: { Authorization: "Bearer " + (key || ""), "Content-Type": "application/json" },
    body: JSON.stringify({ model: g.m, messages }),
  });
  if (!r.ok) return r;
  const text = r.data?.choices?.[0]?.message?.content;
  return text ? { ok: true, text } : { ok: false, status: 502 };
}
