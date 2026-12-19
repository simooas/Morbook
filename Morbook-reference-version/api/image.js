// POST { prompt, quality?, ai } -> { b64, used }  (base64 image, portrait 1024x1536)
import { checkAuth, onlyPost, readBody, fail } from "../lib/util.js";
import { resolveAI, generateImage } from "../lib/providers.js";

export default async function handler(req, res) {
  if (!onlyPost(req, res)) return;
  try {
    const { prompt = "", quality = "medium", shape = "portrait", ai = {} } = readBody(req);
    const { image } = resolveAI(ai);
    if (!checkAuth(req, res, image)) return;
    if (!prompt.trim()) return res.status(400).json({ error: "Empty prompt" });
    const out = await generateImage(image, prompt, shape === "square" ? { width: 1024, height: 1024, quality } : { width: 1024, height: 1536, quality });
    res.status(200).json({ b64: out.b64, used: { provider: image.provider, model: out.model } });
  } catch (e) {
    fail(res, e);
  }
}
