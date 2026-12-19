// POST { field: "seoTitle"|"description"|"tags"|"pagePrompt"|"pageContent", plan, page?, instruction?, ai } -> { value }
import { checkAuth, onlyPost, readBody, fail } from "../lib/util.js";
import { resolveAI, textJSON } from "../lib/providers.js";
import { PREFIX, normalizePage } from "../lib/prompt.js";

const RULES = {
  seoTitle:
    'Write ONE new TPT SEO title, max 75 characters, primary keyword near the start, resource type and grade when relevant, no emojis, no stuffing, no unsupported claims. Return {"value": string}.',
  description:
    'Write a new TPT listing description of 150-300 words: teacher benefit first, exact total page count, student page count, activities, skills, classroom and homeschool uses, preparation, PDF format, printing info, answer key only if included. Never claim features that the pages list does not contain. Return {"value": string}.',
  tags:
    'Suggest exactly 3 TPT subject areas and exactly 6 TPT tags using common TPT names (the user verifies them). Return {"value": {"subjects": [3 strings], "tags": [6 strings]}}.',
  pagePrompt:
    'Rewrite the illustration prompt of the given page, applying the user instruction. Describe the picture only; never ask for text in the image. Keep the exact required prefix at the start. Return {"value": string}.',
  pageContent:
    'Revise the content of the given page as a draft, applying the user instruction. Keep the same layout and the same JSON fields. Keep content accurate, age-appropriate and original. Return {"value": <the page object>}.',
};
const prefixOf = (page) => PREFIX[page.layout === "cover" ? "cover" : "coloring"];

export default async function handler(req, res) {
  if (!onlyPost(req, res)) return;
  try {
    const { field, plan = {}, page = null, instruction = "", ai = {} } = readBody(req);
    const { text } = resolveAI(ai);
    if (!checkAuth(req, res, text)) return;
    if (!RULES[field]) return res.status(400).json({ error: "Unknown field" });

    const summary = {
      product: plan.product,
      seo: plan.seo,
      pages: (plan.pages || []).map((p) => ({ n: p.n, kind: p.kind, title: p.title })),
    };
    let user = `PRODUCT PLAN SUMMARY:\n${JSON.stringify(summary).slice(0, 12000)}`;
    if (field === "pagePrompt" && page) {
      user += `\n\nPAGE ${page.n} (${page.layout}) CURRENT PROMPT:\n${page.prompt}\n\nREQUIRED PREFIX:\n${prefixOf(page)}`;
    }
    if (field === "pageContent" && page) user += `\n\nPAGE:\n${JSON.stringify({ ...page, prompt: undefined, seed: undefined })}`;
    if (instruction) user += `\n\nUSER INSTRUCTION: ${instruction}`;

    const out = await textJSON(
      text,
      `You are HARD AUTO, an expert TPT product creator and SEO specialist. American English. ${RULES[field]}`,
      user,
      4000
    );
    let value = out.value;
    if (field === "pagePrompt" && page) {
      const prefix = prefixOf(page);
      value = String(value || "");
      if (!value.startsWith(prefix)) value = `${prefix} ${value}`;
    }
    if (field === "pageContent" && page) {
      const fixed = normalizePage({ ...(value || {}), layout: page.layout, title: value?.title || page.title }, page.n - 1, plan);
      value = { ...fixed, n: page.n, seed: page.seed, layout: page.layout };
    }
    res.status(200).json({ value });
  } catch (e) {
    fail(res, e);
  }
}
