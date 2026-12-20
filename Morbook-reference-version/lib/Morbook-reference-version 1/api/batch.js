// POST { action: "create"|"status"|"results"|"cancel", ai, ... }
//   create:  { pages: [{ n, prompt, quality }] } -> { id, model, status }
//   status:  { id } -> { status, outputFileId, errorFileId, counts }
//   results: { fileId, skip, limit } -> { items: [{ n, b64 } | { n, error }], total, next }
//   cancel:  { id } -> { id, status }
import { checkAuth, onlyPost, readBody, fail } from "../lib/util.js";
import { resolveAI, createImageBatch, batchStatus, batchResults, cancelBatch } from "../lib/providers.js";

export default async function handler(req, res) {
  if (!onlyPost(req, res)) return;
  try {
    const { action, ai = {}, pages, id, fileId, skip = 0, limit = 5 } = readBody(req);
    const { image } = resolveAI({ ...ai, image: { ...(ai.image || {}), provider: "openai" } });
    if (!image) return res.status(400).json({ error: "Batch mode needs an OpenAI key." });
    if (!checkAuth(req, res, image)) return;
    if (action === "create") return res.status(200).json(await createImageBatch(image, pages));
    if (action === "status") return res.status(200).json(await batchStatus(image, id));
    if (action === "results")
      return res.status(200).json(await batchResults(image, fileId, Math.max(0, skip | 0), Math.min(Math.max(1, limit | 0), 6)));
    if (action === "cancel") return res.status(200).json(await cancelBatch(image, id));
    res.status(400).json({ error: "Unknown action" });
  } catch (e) {
    fail(res, e);
  }
}
