// POST { kind: "text"|"image", ai } -> { ok, provider, model, note }
import { checkAuth, onlyPost, readBody, fail } from "../lib/util.js";
import { resolveAI, testConnection } from "../lib/providers.js";

export default async function handler(req, res) {
  if (!onlyPost(req, res)) return;
  try {
    const { kind = "text", ai = {} } = readBody(req);
    const cfg = resolveAI(ai)[kind === "image" ? "image" : "text"];
    if (!checkAuth(req, res, cfg)) return;
    res.status(200).json(await testConnection(kind === "image" ? "image" : "text", cfg));
  } catch (e) {
    fail(res, e);
  }
}
