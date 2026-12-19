// POST { title, link, pageCount, focus, notes?, images?, titleOnly?, step?, analysis?, ai }
//   step "analysis" -> { analysis, scrape, used }      (step 1 only)
//   step "plan"     -> { plan, analysis, scrape, used } (step 2, with the analysis from step 1)
//   no step         -> both steps in one request
//   -> { plan, analysis, scrape: { ok, reason, images }, used }
//   -> { needsReference: true, scrape } when nothing about the reference could be read
// Step 1 studies the reference (page text, preview pictures, the author's notes).
// Step 2 plans the new product on top of that analysis.
import { checkAuth, onlyPost, readBody, fail, scrapeTPT, fetchImages } from "../lib/util.js";
import { resolveAI, textJSON } from "../lib/providers.js";
import { systemPrompt, userPrompt, normalizePlan, analysisSystemPrompt, analysisUserPrompt, normalizeAnalysis } from "../lib/prompt.js";

const IMG_MIME = /^image\/(jpeg|png|webp)$/;

export default async function handler(req, res) {
  if (!onlyPost(req, res)) return;
  try {
    const { title = "", link = "", pageCount = 16, focus = "", productType = "Auto", printStyle = "color", notes = "", images = [], titleOnly = false, step = "", analysis: given0 = null, ai = {} } = readBody(req);
    const { text } = resolveAI(ai);
    if (!checkAuth(req, res, text)) return;
    if (!title.trim() && !link.trim()) {
      return res.status(400).json({ error: "Give at least a title or a TPT link" });
    }
    const count = Math.min(Math.max(parseInt(pageCount, 10) || 16, 6), 40);
    const scrape = link ? await scrapeTPT(link.trim()) : { ok: false, text: "", reason: "No link" };
    const refNotes = String(notes || "").slice(0, 6000).trim();
    // Screenshots the author added, then the page's own preview pictures.
    const given = (Array.isArray(images) ? images : [])
      .filter((im) => IMG_MIME.test(im?.mime) && typeof im?.b64 === "string" && im.b64.length < 2000000)
      .slice(0, 4)
      .map((im) => ({ mime: im.mime, b64: im.b64 }));
    const planOnly = step === "plan" && given0 && typeof given0 === "object";
    const fromPage = scrape.ok && !planOnly ? await fetchImages(scrape.images || []) : [];
    const pics = [...given, ...fromPage].slice(0, 6);
    const scrapeInfo = { ok: scrape.ok, reason: scrape.reason || "", images: fromPage.length };

    // Never guess the concept from the title alone: ask the author for the reference first.
    if (!planOnly && !scrape.ok && refNotes.length < 40 && !pics.length && !titleOnly) {
      return res.status(200).json({ needsReference: true, scrape: scrapeInfo });
    }

    const used = { provider: text.provider, model: text.model };
    let analysis;
    if (planOnly) {
      analysis = { ...normalizeAnalysis(given0), sources: given0.sources || {} };
    } else {
      const aUser = analysisUserPrompt({ title: title.trim(), link: link.trim(), scraped: scrape.text, notes: refNotes, imageCount: pics.length });
      let raw;
      try {
        raw = await textJSON(text, analysisSystemPrompt(), aUser, 4000, { images: pics, temperature: 0.2 });
      } catch (e) {
        // Some models cannot read pictures: analyze the text alone and say so.
        if (!pics.length || e.status === 401 || e.status === 429) throw e;
        raw = await textJSON(text, analysisSystemPrompt(), analysisUserPrompt({ title: title.trim(), link: link.trim(), scraped: scrape.text, notes: refNotes, imageCount: 0 }), 4000, { temperature: 0.2 });
        raw.unknowns = [...(Array.isArray(raw.unknowns) ? raw.unknowns : []), "Preview pictures could not be read by this AI model"];
        pics.length = 0;
      }
      analysis = { ...normalizeAnalysis(raw), sources: { pageText: scrape.ok, pictures: pics.length, notes: !!refNotes, titleOnly: !!titleOnly && !scrape.ok && !refNotes && !pics.length } };
    }
    if (step === "analysis") return res.status(200).json({ analysis, scrape: scrapeInfo, used });

    const plan = await textJSON(
      text,
      systemPrompt(),
      userPrompt({ title: title.trim(), link: link.trim(), pageCount: count, focus, scraped: scrape.text, productType, printStyle, analysis, notes: refNotes })
    );
    const out = normalizePlan(plan, count, { printStyle });
    out.analysis = analysis;
    res.status(200).json({ plan: out, analysis, scrape: scrapeInfo, used });
  } catch (e) {
    fail(res, e);
  }
}
