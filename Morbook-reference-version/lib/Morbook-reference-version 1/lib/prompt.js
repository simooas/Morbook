// Planner prompt. Pages are drawn in code from the structured content below
// (text, puzzles, answer keys); an image model only draws illustrations
// for the cover art and coloring pages.

// Illustration prompts start with these; they forbid any text inside the picture.
export const PREFIX = {
  cover:
    "Illustration only for a children's educational book cover. Absolutely NO text, NO letters, NO words, NO numbers, NO logos, NO watermark anywhere in the image. Friendly flat cartoon style with clean outlines, bright cheerful colors, plain white background around the scene, centered composition with safe margins.",
  coloring:
    "Coloring page line art only. Pure black outlines on a pure white background, clean closed shapes, medium-thick lines, no shading, no gray, no hatching, no fill. Absolutely NO text, NO letters, NO words, NO numbers, NO border, NO watermark. Centered subject with white space around it.",
};

export const LAYOUTS = ["cover", "directions", "word_search", "maze", "matching", "questions", "writing", "cards", "coloring", "sort", "fill_blank", "trace", "draw_write", "trace_lines", "cut_lines", "dot_to_dot", "count_objects", "answer_key"];
export const PATHS = ["straight", "wave", "zigzag", "bumps", "loops", "steps"];
export const DOT_SHAPES = ["star", "heart", "house", "fish", "tree", "rocket", "sailboat", "moon"];
export const COUNT_SHAPES = ["star", "heart", "circle", "square", "triangle", "flower", "diamond"];
export const STYLES = ["classic", "bubbly", "notebook", "dots", "modern", "ribbon"];
const KIND_OF = { cover: "cover", directions: "directions", coloring: "coloring", answer_key: "answer_key" };

// ---------- step 1: reference analysis ----------
export function analysisSystemPrompt() {
  return `You are a REFERENCE ANALYST for Teachers Pay Teachers (TPT) resources. A teacher-author gives you a reference product (its title, the public text of its TPT page, sometimes preview pictures and their own notes). Study it and describe its EXACT EDUCATIONAL CONCEPT, so a new original product can follow the same concept.

Describe:
- what type of resource it is (activity book, workbook, task cards, coloring book, fine motor pack, centers, unit...)
- the main educational concept: what makes it special and what children actually do with it
- theme, grade level and age range
- every activity type it contains, HOW CHILDREN INTERACT with each one (trace, cut, glue, color, count, write, circle, match, sort, draw...), and roughly how much of the product each takes
- learning objectives
- page-by-page organization or sections, as far as you can tell
- difficulty progression
- visual presentation (illustration style, black & white or color, fonts, layout feel)

HONESTY RULES
- Use ONLY what is in the page text, the pictures and the teacher's notes. Say for each activity type where you saw it: "description", "preview image", "teacher notes" or "title only".
- Never pretend you inspected pages you cannot see. Put everything you could not check in "unknowns".
- "confidence": "high" when preview pictures or a detailed "what's included" list show the activities, "medium" when only a general description is available, "low" when you only have the title.
- Describe the concept; never copy the reference's wording, characters or branding.

OUTPUT: ONLY a JSON object:
{ "resourceType": string, "concept": string, "theme": string, "gradeLevel": string, "ageRange": string,
  "activityTypes": [ { "name": string, "howChildrenInteract": string, "share": string, "seenIn": string } ],
  "objectives": [string], "organization": string, "progression": string, "visualStyle": string,
  "specialFeatures": [string], "pageCount": string, "unknowns": [string], "confidence": "high" | "medium" | "low" }`;
}

export function analysisUserPrompt({ title, link, scraped, notes = "", imageCount = 0 }) {
  return `REFERENCE TITLE: ${title}
LINK: ${link || "none"}
PREVIEW PICTURES ATTACHED: ${imageCount}
${notes ? `TEACHER'S NOTES ABOUT THE REFERENCE:\n"""\n${notes}\n"""\n` : ""}
TPT PAGE TEXT (public, may be partial):
"""
${scraped || "The page could not be read."}
"""`;
}

const CONF = ["high", "medium", "low"];
export function normalizeAnalysis(a = {}) {
  const s = (v, n = 600) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const list = (v, n, len = 300) => (Array.isArray(v) ? v : []).map((x) => s(x, len)).filter(Boolean).slice(0, n);
  return {
    resourceType: s(a.resourceType, 120),
    concept: s(a.concept, 900),
    theme: s(a.theme, 160),
    gradeLevel: s(a.gradeLevel, 60),
    ageRange: s(a.ageRange, 60),
    activityTypes: (Array.isArray(a.activityTypes) ? a.activityTypes : [])
      .map((x) => ({ name: s(x?.name, 80), howChildrenInteract: s(x?.howChildrenInteract, 240), share: s(x?.share, 60), seenIn: s(x?.seenIn, 40) }))
      .filter((x) => x.name)
      .slice(0, 14),
    objectives: list(a.objectives, 8),
    organization: s(a.organization, 900),
    progression: s(a.progression, 500),
    visualStyle: s(a.visualStyle, 400),
    specialFeatures: list(a.specialFeatures, 8),
    pageCount: s(a.pageCount, 40),
    unknowns: list(a.unknowns, 10),
    confidence: CONF.includes(a.confidence) ? a.confidence : "low",
  };
}

// ---------- step 2: the new product's blueprint ----------
export function systemPrompt() {
  return `You are an expert Teachers Pay Teachers (TPT) instructional designer helping a teacher-author plan an ORIGINAL resource. You produce an instructional BLUEPRINT and DRAFT content; the teacher-author makes the educational decisions, rewrites the content in their own voice, verifies accuracy and approves the final resource. Follow TPT's AI policy: AI assists with research, outlining and drafts; the resource must reflect the teacher-author's own instructional design.

The user gives you the TITLE for the new product, a REFERENCE ANALYSIS of a TPT product, and the reference page text.
THE REFERENCE ANALYSIS IS THE FOUNDATION OF THE NEW PRODUCT: the reference decides the concept, the resource type, the kinds of activities, how children interact with them, their share of the pages, the organization and the difficulty progression. The title decides the theme and direction. Never fall back on a generic template and never guess the concept from the title alone.
Recreate the same educational concept as a NEW, ORIGINAL product: new activity content, new examples, new pages. Do not just change the title, characters or vocabulary of the reference's pages.

ORIGINALITY
- Never copy the reference's title, wording, activities, illustrations, characters or branding.
- Never use copyrighted or trademarked characters, brands, movies, games or celebrities.
- Never invent facts about the reference. If a fact is not in the scraped text, write "Not visible".

HOW PAGES ARE MADE
- Each page is drawn by software from the fields you give (title, instructions, items, words, pairs, questions). Text on pages is typed by software, so spelling stays exact.
- An image model draws ONLY the cover illustration and coloring-page line art, from the "art" field. "art" describes the picture only: subject, scene, pose, number of elements. Never ask for text in the picture.

PAGE LAYOUTS (field "layout")
- "cover": page 1 only. Fields: title (the new product title), subtitle (max 6 words), band (e.g. "SCIENCE | GRADES 3-5"), art.
- "directions": teacher directions. items = 3-6 short steps, materials = 2-5 items, tips = 0-3 items.
- "word_search": words = 6-12 single words, 3-12 letters, A-Z only, on the theme. gridSize 10-14 (10 for K-2).
- "maze": gridSize 8-16 (8 for K-1, 12 for 2-3, 16 for 4+). Title and a one-line instruction on the theme.
- "matching": pairs = 4-8 [left, right] pairs (word-picture name, term-definition, question-answer). Each side max 8 words.
- "questions": questions = 4-8 { q, a, choices? }. q max 20 words, a = the correct answer, choices = 3-4 short options (include the answer) or omit for written answers.
- "writing": instructions = the prompt; items = 2-4 short sentence starters or checklist points. primaryLines true for K-2.
- "cards": items = 4-12 short task cards, each max 25 words.
- "coloring": a coloring page; art = the line-art subject. Title max 6 words.
- "sort": cut-and-sort. categories = 2-3 short group names; sortItems = 6-12 { text, cat } (text max 4 words, cat = one of the categories).
- "fill_blank": questions = 4-8 { q, a } where q is a sentence with "___" for the missing word and a = the missing word; words = optional word bank (otherwise built from the answers).
- "trace": items = 3-6 short words or a short sentence to trace (letters, sight words, vocabulary). For PreK-2.
- "draw_write": draw a picture and write about it. items = 1-3 sentence starters; primaryLines true for K-2.
- "trace_lines": fine motor / pre-writing. paths = 3-6 of: straight, wave, zigzag, bumps, loops, steps (children trace each dashed path from start to finish).
- "cut_lines": scissor skills. paths = 3-5 of the same kinds (children cut along each line).
- "dot_to_dot": connect the numbered dots. shape = one of star, heart, house, fish, tree, rocket, sailboat, moon; dots = 8-40 (10-15 for PreK-K, 20+ for older).
- "count_objects": count and write the number. rows = 4-6 { shape, count } with shape one of star, heart, circle, square, triangle, flower, diamond and count 1-20.
- "answer_key": no fields; the software builds it from word search, maze, matching, questions, sort, fill_blank, dot_to_dot and count_objects pages.

PRODUCT RULES
- American English, US grade levels. Age-appropriate, accurate content. Every question has one correct answer.
- Follow the PRODUCT TYPE (Coloring Books = mostly "coloring"; Worksheets = activity layouts; Auto = what fits the reference).
- FOLLOW THE REFERENCE CONCEPT: use the reference's activity types in about the same proportions, organization and progression (a fine motor pack gets tracing, cutting and dot-to-dot pages, a sort product gets sort pages, a task-card product gets cards, a coloring book gets coloring pages...). Never replace them with unrelated worksheets. Use word search, maze or questions only when the reference has them.
- For each page, "fromReference" names the reference activity type or concept element the page recreates.
- If a reference activity type cannot be drawn with the layouts above, use the closest layout and list it in "gaps" as { "activity": string, "handledAs": string }, so the teacher-author can add it.
- PAGE ORDER = THE REFERENCE'S ORGANIZATION. Page 1 is always the cover. Add a "directions" page ONLY if the reference has a teacher directions / how-to-use page; otherwise go straight to student pages. Add an "answer_key" page ONLY if the reference has one and there are pages it covers. Never use one fixed structure for every product: two products from different references must have different page plans.
- Every student page must be a real activity children complete (no generic filler such as "step cards" telling them to color, cut and glue).
- NO credits page and NO thank-you page.
- Vary the activities. Never repeat the same task to pad the page count.
- Titles max 6 words. Instructions one sentence, max 18 words.

BLUEPRINT (for every page, add)
- "purpose": the pedagogical purpose of the page (one sentence: which objective and skill it practices).
- "authorTodo": what the teacher-author must contribute or verify on this page (e.g. "Write your own examples from your classroom", "Check the facts", "Choose words your students know").

SEO (drafts the teacher will rewrite)
- seo.title max 75 characters, primary keyword near the start, resource type and grade when relevant.
- description 150-300 words: teacher benefit first, exact page count, activities, skills, uses, prep, PDF format, answer key only if included.

OUTPUT: ONLY a JSON object:
{
  "reference": { "title": string, "verified": { "price": string, "grades": string, "pageCount": string, "format": string, "rating": string, "activityTypes": string }, "whySells": [string], "complaints": [string], "opportunity": string },
  "product": { "title": string, "theme": string, "gradeLevel": string, "ageRange": string, "objectives": [3-5 learning objectives], "differentiation": [2-4 ideas for support and extension], "qualityChecks": [3-6 checks specific to this product], "subjects": [3 strings], "tags": [6 strings], "skills": [string], "teacherPrep": string, "palette": [{ "name": string, "hex": string }], "improvements": [string] },
  "seo": { "title": string, "secondary": [string], "longTail": string },
  "description": string,
  "design": string,
  "artStyle": string,
  "style": string,
  "pages": [ { "n": number, "layout": string, "title": string, "instructions": string, "subtitle": string, "band": string, "items": [string], "materials": [string], "tips": [string], "words": [string], "pairs": [[string, string]], "categories": [string], "sortItems": [{ "text": string, "cat": string }], "questions": [{ "q": string, "a": string, "choices": [string] }], "gridSize": number, "primaryLines": boolean, "art": string, "paths": [string], "shape": string, "dots": number, "rows": [{ "shape": string, "count": number }], "purpose": string, "authorTodo": string, "fromReference": string } ],
  "gaps": [{ "activity": string, "handledAs": string }],
  "previewPlan": string
}
"pages" has exactly the number of pages requested, numbered from 1. Omit fields a layout does not use. "palette" has 3-5 printable colors that fit the theme and the reference's look (winter = icy blues and purple, ocean = teal, navy and coral, fall = orange, brown and red, spring = greens and pinks...). The FIRST color is used for title banners and borders behind white text: make it a strong, darker color, never yellow or pastel. "style" is one of: classic, bubbly, notebook, dots, modern, ribbon, picked to fit the reference's look and grade (bubbly/dots for PreK-1, notebook/modern for older grades, ribbon for seasonal and holiday products). "artStyle" is one sentence describing one consistent illustration style for all art.`;
}

export function userPrompt({ title, link, pageCount, focus, scraped, productType = "Auto", printStyle = "color", analysis = null, notes = "" }) {
  return `TITLE: ${title}
LINK: ${link}
REQUESTED TOTAL PAGES: ${pageCount}
PRODUCT TYPE: ${productType || "Auto"}
PRINT STYLE: ${printStyle === "bw" ? "BLACK & WHITE interior (cover still full color)" : "FULL COLOR"}
${focus ? `EXTRA NOTES: ${focus}\n` : ""}${analysis ? `REFERENCE ANALYSIS (the foundation: follow this concept):\n${JSON.stringify(analysis)}\n` : ""}${notes ? `TEACHER'S NOTES ABOUT THE REFERENCE:\n"""\n${notes}\n"""\n` : ""}
SCRAPED REFERENCE PAGE (public text, may be partial):
"""
${scraped || "Reference page could not be read. Use the title only and mark reference facts as Not visible."}
"""`;
}

// ---------- validation ----------

const str = (v, max = 400) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const strList = (v, maxItems, maxLen = 200) => (Array.isArray(v) ? v : []).map((x) => str(x, maxLen)).filter(Boolean).slice(0, maxItems);

function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function guessLayout(p, i) {
  if (i === 0) return "cover";
  if (LAYOUTS.includes(p.layout)) return p.layout;
  if (p.kind === "coloring") return "coloring";
  if (p.kind === "answer_key") return "answer_key";
  if (p.kind === "directions") return "directions";
  if (Array.isArray(p.words) && p.words.length) return "word_search";
  if (Array.isArray(p.pairs) && p.pairs.length) return "matching";
  if (Array.isArray(p.sortItems) && p.sortItems.length) return "sort";
  if (Array.isArray(p.questions) && p.questions.length) return "questions";
  return "cards";
}

// Builds the illustration prompt for pages that need art.
export function artPrompt(page, artStyle = "") {
  if (page.layout === "cover") return `${PREFIX.cover} Scene: ${page.art || page.title}. ${artStyle}`.trim();
  if (page.layout === "coloring") return `${PREFIX.coloring} Subject: ${page.art || page.title}.`.trim();
  return "";
}

export function normalizePage(p, i, plan) {
  const layout = guessLayout(p, i);
  const page = { n: i + 1, layout, kind: KIND_OF[layout] || "activity", title: str(p.title, 80) || `Page ${i + 1}` };
  page.instructions = str(p.instructions, 220);
  if (layout === "cover") {
    page.title = str(p.title, 90) || str(plan.product?.title, 90) || page.title;
    page.subtitle = str(p.subtitle, 60);
    page.band = str(p.band, 60) || [plan.product?.subjects?.[0], plan.product?.gradeLevel].filter(Boolean).join(" | ").toUpperCase();
    page.instructions = "";
  }
  if (layout === "directions") {
    page.items = strList(p.items, 6);
    page.materials = strList(p.materials, 5, 80);
    page.tips = strList(p.tips, 3);
  }
  if (layout === "word_search") {
    const words = strList(p.words?.length ? p.words : p.items, 12, 20).map((w) => w.toUpperCase().replace(/[^A-Z]/g, "")).filter((w) => w.length >= 2 && w.length <= 14);
    page.words = [...new Set(words)];
    page.gridSize = Math.min(Math.max(Number(p.gridSize) || 12, 8), 16);
  }
  if (layout === "maze") page.gridSize = Math.min(Math.max(Number(p.gridSize) || 12, 6), 24);
  if (layout === "matching") {
    page.pairs = (Array.isArray(p.pairs) ? p.pairs : [])
      .map((x) => (Array.isArray(x) ? [str(x[0], 80), str(x[1], 80)] : [str(x?.left, 80), str(x?.right, 80)]))
      .filter(([a, b]) => a && b)
      .slice(0, 8);
  }
  if (layout === "questions") {
    page.questions = (Array.isArray(p.questions) ? p.questions : [])
      .map((q) => ({ q: str(q?.q, 200), a: str(q?.a, 120), choices: strList(q?.choices, 4, 60) }))
      .filter((q) => q.q)
      .slice(0, 8);
  }
  if (layout === "writing") {
    page.items = strList(p.items, 4, 120);
    page.primaryLines = p.primaryLines === true;
  }
  if (layout === "cards") page.items = strList(p.items, 12, 220);
  if (layout === "sort") {
    page.categories = strList(p.categories, 3, 40);
    page.sortItems = (Array.isArray(p.sortItems) ? p.sortItems : [])
      .map((x) => (Array.isArray(x) ? { text: str(x[0], 60), cat: str(x[1], 40) } : { text: str(x?.text, 60), cat: str(x?.cat, 40) }))
      .filter((x) => x.text)
      .slice(0, 12);
    if (page.categories.length < 2) page.categories = [...new Set(page.sortItems.map((x) => x.cat).filter(Boolean))].slice(0, 3);
  }
  if (layout === "fill_blank") {
    page.questions = (Array.isArray(p.questions) ? p.questions : [])
      .map((q) => ({ q: str(q?.q, 200), a: str(q?.a, 60), choices: [] }))
      .filter((q) => q.q)
      .slice(0, 8);
    page.words = strList(p.words, 10, 30);
  }
  if (layout === "trace") page.items = strList(p.items?.length ? p.items : p.words, 6, 40);
  if (layout === "draw_write") {
    page.items = strList(p.items, 3, 120);
    page.primaryLines = p.primaryLines === true;
  }
  if (layout === "trace_lines" || layout === "cut_lines") {
    const paths = strList(p.paths, 6, 20).map((x) => x.toLowerCase()).filter((x) => PATHS.includes(x));
    page.paths = paths.length >= 2 ? paths : layout === "cut_lines" ? ["straight", "wave", "zigzag", "bumps"] : ["straight", "wave", "zigzag", "bumps", "loops"];
  }
  if (layout === "dot_to_dot") {
    const sh = str(p.shape, 20).toLowerCase();
    page.shape = DOT_SHAPES.includes(sh) ? sh : DOT_SHAPES[hash(page.title) % DOT_SHAPES.length];
    page.dots = Math.min(Math.max(Math.round(Number(p.dots) || 20), 8), 40);
  }
  if (layout === "count_objects") {
    page.rows = (Array.isArray(p.rows) ? p.rows : [])
      .map((r) => ({ shape: COUNT_SHAPES.includes(String(r?.shape).toLowerCase()) ? String(r.shape).toLowerCase() : "star", count: Math.min(Math.max(Math.round(Number(r?.count) || 1), 1), 20) }))
      .slice(0, 6);
    if (!page.rows.length) page.rows = [3, 5, 2, 7, 4].map((count, k) => ({ shape: COUNT_SHAPES[k], count }));
  }
  if (layout === "cover" || layout === "coloring") page.art = str(p.art, 600) || page.title;
  page.purpose = str(p.purpose, 240);
  page.authorTodo = str(p.authorTodo, 240);
  page.fromReference = str(p.fromReference, 200);
  page.prompt = artPrompt(page, str(plan.artStyle, 300));
  page.seed = hash(`${page.title}|${page.n}|${plan.product?.title || ""}`);
  return page;
}

const PRESETS = [
  ["#1e6fb8", "#ff8a5b", "#2bb3a3"], ["#8e44ad", "#e84a7f", "#f5a623"], ["#2e7d4f", "#f2a541", "#8a5a3c"],
  ["#d6457f", "#4aa3df", "#f6b93b"], ["#d9480f", "#f3a712", "#6c4ab6"], ["#12897b", "#5a5bd4", "#f9a03f"],
  ["#2d6cdf", "#e63946", "#f4b400"], ["#1d4e89", "#4cc9f0", "#7b2cbf"], ["#9c4f1b", "#606c38", "#e0a458"], ["#5f2a84", "#e05780", "#2ec4b6"],
];
function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }).reduce((t, c, i) => t + c * [0.2126, 0.7152, 0.0722][i], 0);
}
// Palette with a strong first color (it carries white text); falls back to a preset.
export function fixPalette(list, seed = 0) {
  const hexes = (Array.isArray(list) ? list : []).map((c) => (typeof c === "string" ? c : c?.hex)).filter((c) => /^#[0-9a-f]{6}$/i.test(c || ""));
  let pick = hexes.length >= 3 ? hexes : PRESETS[seed % PRESETS.length];
  let strong = pick.findIndex((c) => lum(c) < 0.3);
  if (strong < 0) {
    // All light or pastel colors: white titles would be unreadable, so use a ready-made palette.
    pick = PRESETS[seed % PRESETS.length];
    strong = 0;
  }
  const ordered = [pick[strong], ...pick.filter((_, i) => i !== strong)];
  return ordered.map((hex) => ({ name: hex, hex }));
}

export function normalizePlan(plan, pageCount, { printStyle = "color" } = {}) {
  if (!plan || !Array.isArray(plan.pages)) throw new Error("Plan has no pages");
  plan.mode = "code";
  plan.style = STYLES.includes(plan.style) ? plan.style : STYLES[hash(String(plan.product?.title || plan.seo?.title || "")) % STYLES.length];
  plan.printStyle = printStyle;
  plan.pages = plan.pages.slice(0, Math.max(pageCount, 1)).map((p, i) => normalizePage(p || {}, i, plan));
  if (plan.seo && typeof plan.seo.title === "string" && plan.seo.title.length > 75) plan.seo.titleTooLong = true;
  plan.product = plan.product || {};
  plan.product.palette = fixPalette(plan.product.palette, hash(String(plan.product.title || "")));
  plan.product.objectives = strList(plan.product.objectives, 6, 200);
  plan.product.differentiation = strList(plan.product.differentiation, 5, 200);
  plan.product.qualityChecks = strList(plan.product.qualityChecks, 8, 200);
  plan.product.totalPages = plan.pages.length;
  plan.product.studentPages = plan.pages.filter((p) => p.kind === "activity" || p.kind === "coloring").length;
  plan.gaps = (Array.isArray(plan.gaps) ? plan.gaps : [])
    .map((g) => ({ activity: str(g?.activity, 120), handledAs: str(g?.handledAs, 200) }))
    .filter((g) => g.activity)
    .slice(0, 10);
  return plan;
}
