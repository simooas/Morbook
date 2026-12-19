// AI providers: text (OpenAI or Gemini) and images (fal.ai or OpenAI).
// Keys come from the user's AI Settings (sent with each request, never stored on the server)
// or, as a fallback, from Vercel environment variables.

const ENV = {
  openai: () => process.env.OPENAI_API_KEY || "",
  gemini: () => process.env.GEMINI_API_KEY || "",
  fal: () => process.env.FAL_KEY || "",
};

export const DEFAULT_MODELS = {
  text: { openai: "gpt-4.1", gemini: "gemini-3.5-flash" },
  image: { fal: "fal-ai/flux/schnell", openai: "auto" }, // auto = gpt-image-1-mini, or the cheapest model the account has
};

const clean = (s) => String(s || "").trim();

// The user's own keys win over server keys; within each, the order decides.
function pick(order, keys) {
  for (const p of order) if (clean(keys[p])) return { provider: p, key: clean(keys[p]), fromEnv: false };
  for (const p of order) if (ENV[p]()) return { provider: p, key: ENV[p](), fromEnv: true };
  return null;
}

// ai = { keys: { openai, gemini, fal }, text: { provider, model }, image: { provider, model } }
export function resolveAI(ai = {}) {
  const keys = ai.keys || {};
  const tp = ai.text?.provider || "auto";
  const ip = ai.image?.provider || "auto";
  const text = pick(tp === "auto" ? ["openai", "gemini"] : [tp], keys);
  const image = pick(ip === "auto" ? ["openai", "fal"] : [ip], keys);
  if (text) text.model = clean(ai.text?.model) || process.env[`${text.provider.toUpperCase()}_TEXT_MODEL`] || DEFAULT_MODELS.text[text.provider];
  if (image) image.model = clean(ai.image?.model) || (image.provider === "openai" && process.env.OPENAI_IMAGE_MODEL) || DEFAULT_MODELS.image[image.provider];
  return { text, image };
}

export class AIError extends Error {
  constructor(msg, status = 500) {
    super(msg);
    this.status = status;
  }
}

async function readJSON(r) {
  return r.json().catch(() => ({}));
}

function errMsg(provider, r, data) {
  const m = data?.error?.message || data?.detail?.[0]?.msg || data?.detail || data?.message || `${provider} error ${r.status}`;
  return `${provider}: ${typeof m === "string" ? m : JSON.stringify(m)}`;
}

// ---------- text ----------

function parseJSONText(text) {
  const t = String(text || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(t);
  } catch {
    throw new AIError("The AI answer was not valid JSON (it may have been cut off). Try fewer pages.", 502);
  }
}

// images: optional [{ mime, b64 }] (reference preview pictures) sent with the user message.
export async function textJSON(cfg, system, user, maxTokens = 16000, { images = [], temperature = 0.7 } = {}) {
  if (!cfg) throw new AIError("No text AI connected. Add an OpenAI or Gemini key in AI Settings.", 400);
  if (cfg.provider === "openai") {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: cfg.model,
        response_format: { type: "json_object" },
        max_tokens: maxTokens,
        temperature,
        messages: [
          { role: "system", content: system },
          {
            role: "user",
            content: images.length
              ? [{ type: "text", text: user }, ...images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.b64}`, detail: "low" } }))]
              : user,
          },
        ],
      }),
    });
    const data = await readJSON(r);
    if (!r.ok) throw new AIError(errMsg("OpenAI", r, data), r.status);
    return parseJSONText(data?.choices?.[0]?.message?.content);
  }
  if (cfg.provider === "gemini") {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`,
      {
        method: "POST",
        headers: { "x-goog-api-key": cfg.key, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }, ...images.map((im) => ({ inlineData: { mimeType: im.mime, data: im.b64 } }))] }],
          generationConfig: { responseMimeType: "application/json", maxOutputTokens: maxTokens, temperature },
        }),
      }
    );
    const data = await readJSON(r);
    if (!r.ok) throw new AIError(errMsg("Gemini", r, data), r.status);
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
    if (!text) throw new AIError(`Gemini returned no text (${data?.candidates?.[0]?.finishReason || "empty"})`, 502);
    return parseJSONText(text);
  }
  throw new AIError(`Unknown text provider ${cfg.provider}`, 400);
}

// ---------- images ----------

// OpenAI image models change names over time and some need organization verification.
// "auto" (or a model the account cannot use) picks the cheapest model this key can access.
const OPENAI_IMAGE_PREFERENCE = ["gpt-image-1-mini", "gpt-image-1.5", "gpt-image-1", "gpt-image-2", "chatgpt-image-latest"];
const modelCache = new Map();

export async function listOpenAIImageModels(key) {
  const r = await fetch("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` } });
  const data = await readJSON(r);
  if (!r.ok) throw new AIError(errMsg("OpenAI", r, data), r.status);
  return (data.data || []).map((m) => m.id).filter((id) => /^(gpt-image|chatgpt-image)/.test(id));
}

export function rankImageModels(ids) {
  const known = OPENAI_IMAGE_PREFERENCE.filter((m) => ids.includes(m));
  const others = ids.filter((m) => !known.includes(m) && !/\d{4}-\d{2}-\d{2}$/.test(m)).sort().reverse();
  return [...known, ...others];
}

async function bestOpenAIImageModel(key, refresh = false) {
  const cacheKey = key.slice(-12);
  const hit = modelCache.get(cacheKey);
  if (hit && !refresh && Date.now() - hit.at < 10 * 60 * 1000) return hit.model;
  const ranked = rankImageModels(await listOpenAIImageModels(key));
  if (!ranked.length) {
    throw new AIError(
      "Your OpenAI account has no image model available. Open platform.openai.com → Settings → Organization → General and verify your organization, then try again (it can take a few minutes).",
      403
    );
  }
  modelCache.set(cacheKey, { model: ranked[0], at: Date.now() });
  return ranked[0];
}

const modelMissing = (r, data) =>
  r.status === 404 || data?.error?.code === "model_not_found" || /does not exist|not have access|must be verified/i.test(data?.error?.message || "");

const FAL_MODEL = /^[a-z0-9][\w.-]*(\/[\w.-]+)+$/i;

function toBase64(buf) {
  return Buffer.from(buf).toString("base64");
}

// Returns { b64, model }: base64 PNG/JPEG data and the model that made it.
export async function generateImage(cfg, prompt, { width = 1024, height = 1536, quality = "medium" } = {}) {
  if (!cfg) throw new AIError("No image AI connected. Add a fal.ai or OpenAI key in AI Settings.", 400);
  if (cfg.provider === "openai") {
    const size = width === height ? "1024x1024" : width > height ? "1536x1024" : "1024x1536";
    const call = (model) =>
      fetch("https://api.openai.com/v1/images/generations", {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          prompt: prompt.slice(0, 30000),
          size,
          quality: ["low", "medium", "high"].includes(quality) ? quality : "medium",
          n: 1,
        }),
      });
    let model = !cfg.model || cfg.model === "auto" ? await bestOpenAIImageModel(cfg.key) : cfg.model;
    let r = await call(model);
    let data = await readJSON(r);
    if (!r.ok && modelMissing(r, data)) {
      const fallback = await bestOpenAIImageModel(cfg.key, true);
      if (fallback !== model) {
        model = fallback;
        r = await call(model);
        data = await readJSON(r);
      }
    }
    if (!r.ok) throw new AIError(errMsg("OpenAI", r, data), r.status);
    const b64 = data?.data?.[0]?.b64_json;
    if (!b64) throw new AIError("OpenAI returned no image", 502);
    return { b64, model };
  }
  if (cfg.provider === "fal") {
    if (!FAL_MODEL.test(cfg.model)) throw new AIError("Invalid fal.ai model id", 400);
    const r = await fetch(`https://fal.run/${cfg.model}`, {
      method: "POST",
      headers: { Authorization: `Key ${cfg.key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: prompt.slice(0, 6000),
        image_size: { width, height },
        num_images: 1,
        output_format: "png",
        enable_safety_checker: true,
      }),
    });
    const data = await readJSON(r);
    if (!r.ok) throw new AIError(errMsg("fal.ai", r, data), r.status);
    const url = data?.images?.[0]?.url || data?.image?.url;
    if (!url) throw new AIError("fal.ai returned no image", 502);
    if (url.startsWith("data:")) return { b64: url.split(",")[1], model: cfg.model };
    if (!url.startsWith("https://")) throw new AIError("fal.ai returned an unexpected image address", 502);
    const img = await fetch(url);
    if (!img.ok) throw new AIError(`Could not download the fal.ai image (${img.status})`, 502);
    return { b64: toBase64(await img.arrayBuffer()), model: cfg.model };
  }
  throw new AIError(`Unknown image provider ${cfg.provider}`, 400);
}

// Cheap connection check.
export async function testConnection(kind, cfg) {
  if (!cfg) throw new AIError(`No ${kind} AI connected`, 400);
  if (kind === "text") {
    const out = await textJSON(cfg, 'Reply with the JSON object {"ok": true}.', "ping", 50);
    return { ok: out?.ok === true || !!out, provider: cfg.provider, model: cfg.model };
  }
  if (cfg.provider === "openai") {
    const ranked = rankImageModels(await listOpenAIImageModels(cfg.key));
    if (!ranked.length) await bestOpenAIImageModel(cfg.key, true); // throws the verification message
    const auto = !cfg.model || cfg.model === "auto";
    if (!auto && !ranked.includes(cfg.model)) {
      throw new AIError(`Your account cannot use "${cfg.model}". Available image models: ${ranked.join(", ")}. Leave the model empty to pick the best one automatically.`, 400);
    }
    return { ok: true, provider: "openai", model: auto ? ranked[0] : cfg.model, note: `Image models on your account: ${ranked.join(", ")}` };
  }
  await generateImage(cfg, "a simple black outline of a star on white", { width: 256, height: 256 });
  return { ok: true, provider: cfg.provider, model: cfg.model, note: "Made one small test image." };
}

// ---------- OpenAI Batch API (50% cheaper, same model and quality, results within 24h) ----------

const OA = "https://api.openai.com/v1";

async function oa(key, path, init = {}) {
  const r = await fetch(`${OA}${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, ...(init.headers || {}) } });
  return r;
}

export async function createImageBatch(cfg, pages, { width = 1024, height = 1536 } = {}) {
  if (!cfg || cfg.provider !== "openai") throw new AIError("Batch mode needs an OpenAI key for images.", 400);
  if (!Array.isArray(pages) || !pages.length) throw new AIError("No pages to send", 400);
  const model = !cfg.model || cfg.model === "auto" ? await bestOpenAIImageModel(cfg.key) : cfg.model;
  const size = width === height ? "1024x1024" : width > height ? "1536x1024" : "1024x1536";
  const jsonl = pages
    .map((p) =>
      JSON.stringify({
        custom_id: `p${Number(p.n)}`,
        method: "POST",
        url: "/v1/images/generations",
        body: {
          model,
          prompt: String(p.prompt || "").slice(0, 30000),
          size: p.shape === "square" ? "1024x1024" : size,
          quality: ["low", "medium", "high"].includes(p.quality) ? p.quality : "medium",
          n: 1,
          output_format: "jpeg",
          output_compression: 92,
        },
      })
    )
    .join("\n");
  const form = new FormData();
  form.append("purpose", "batch");
  form.append("file", new Blob([jsonl], { type: "application/jsonl" }), "morbook-batch.jsonl");
  const up = await oa(cfg.key, "/files", { method: "POST", body: form });
  const file = await readJSON(up);
  if (!up.ok) throw new AIError(errMsg("OpenAI", up, file), up.status);
  const r = await oa(cfg.key, "/batches", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ input_file_id: file.id, endpoint: "/v1/images/generations", completion_window: "24h", metadata: { app: "morbook" } }),
  });
  const batch = await readJSON(r);
  if (!r.ok) throw new AIError(errMsg("OpenAI", r, batch), r.status);
  return { id: batch.id, model, status: batch.status };
}

export async function batchStatus(cfg, id) {
  if (!/^batch_[\w-]+$/.test(String(id))) throw new AIError("Invalid batch id", 400);
  const r = await oa(cfg.key, `/batches/${id}`);
  const b = await readJSON(r);
  if (!r.ok) throw new AIError(errMsg("OpenAI", r, b), r.status);
  return {
    id: b.id,
    status: b.status,
    outputFileId: b.output_file_id || null,
    errorFileId: b.error_file_id || null,
    counts: b.request_counts || null,
  };
}

// Returns a slice of results so each response stays under Vercel's response size limit.
export async function batchResults(cfg, fileId, skip = 0, limit = 5) {
  if (!/^file-[\w-]+$/.test(String(fileId))) throw new AIError("Invalid file id", 400);
  const r = await oa(cfg.key, `/files/${fileId}/content`);
  if (!r.ok) throw new AIError(errMsg("OpenAI", r, await readJSON(r)), r.status);
  const lines = (await r.text()).split("\n").filter((l) => l.trim());
  const items = lines.slice(skip, skip + limit).map((line) => {
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      return { n: null, error: "Unreadable result line" };
    }
    const n = Number(String(o.custom_id || "").replace(/^p/, "")) || null;
    const body = o.response?.body;
    const b64 = body?.data?.[0]?.b64_json;
    if (o.response?.status_code === 200 && b64) return { n, b64 };
    return { n, error: o.error?.message || body?.error?.message || `Failed (${o.response?.status_code || "no response"})` };
  });
  return { items, total: lines.length, next: skip + limit < lines.length ? skip + limit : null };
}

export async function cancelBatch(cfg, id) {
  if (!/^batch_[\w-]+$/.test(String(id))) throw new AIError("Invalid batch id", 400);
  const r = await oa(cfg.key, `/batches/${id}/cancel`, { method: "POST" });
  const b = await readJSON(r);
  if (!r.ok) throw new AIError(errMsg("OpenAI", r, b), r.status);
  return { id: b.id, status: b.status };
}
