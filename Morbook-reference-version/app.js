// Morbook — TPT bulk production: input, queue, dashboard, product review, QA, export.
import {
  parseBulk, parseCSV, rowsToProducts, validateBatch, progressOf, estimateCost, fileSafe, quoteProduct, PRODUCT_TYPES,
} from "./parse.js";
import { store, loadSettings, saveSettings, loadKeys, saveKeys } from "./store.js";
import { buildPdf, buildThumbnails, buildZip, download, loadImage, scenePrompt, previewPages } from "./exportkit.js";
import { checkPage, findDuplicates, checkPdf, checkZip } from "./qa.js";
import { renderPage, renderEditable, NEEDS_ART, GRADED, STYLES, PALETTES, styleOf, DOT_SHAPES } from "./render.js";
import { buildPptx } from "./pptx.js";
import { paletteOf } from "./parse.js";

const PAGE_W = 1414;
const PAGE_H = 2000;
// USD per 1024x1536 image (OpenAI list prices). Batch mode costs half.
const PRICES = {
  "gpt-image-1.5": { low: 0.013, medium: 0.05, high: 0.2 },
  "gpt-image-1": { low: 0.016, medium: 0.063, high: 0.25 },
  "gpt-image-1-mini": { low: 0.006, medium: 0.015, high: 0.052 },
};
// Square 1024x1024 (cover art).
const PRICES_SQUARE = {
  "gpt-image-1.5": { low: 0.009, medium: 0.034, high: 0.133 },
  "gpt-image-1": { low: 0.011, medium: 0.042, high: 0.167 },
  "gpt-image-1-mini": { low: 0.005, medium: 0.011, high: 0.036 },
};
const DEFAULT_IMAGE_MODEL = "gpt-image-1-mini"; // cheapest; the server uses it when the model field is empty
const priceTable = (model) => PRICES[model] || PRICES[DEFAULT_IMAGE_MODEL];
const RATES = { plan: 0.05, image: PRICES[DEFAULT_IMAGE_MODEL], fal: 0.01 };
const imageCost = (provider, quality, model, batch = false, shape = "portrait") => {
  if (provider === "fal") return RATES.fal;
  const t = shape === "square" ? PRICES_SQUARE[model] || PRICES_SQUARE[DEFAULT_IMAGE_MODEL] : priceTable(model);
  return (t[quality] ?? t.medium) * (batch ? 0.5 : 1);
};
// Up-front estimate for a code-made book: plan + cover art + coloring pages (the only AI pictures).
function quoteBook(pages, coloringPages) {
  const model = settings.ai.image.model || DEFAULT_IMAGE_MODEL;
  const k = settings.batch ? 0.5 : 1;
  const cover = imageCost("openai", settings.coverHigh !== false ? "high" : settings.quality, model, false, "square") * k;
  const art = imageCost("openai", settings.quality, model) * k;
  return RATES.plan + cover + Math.max(0, Math.min(coloringPages, pages - 1)) * art;
}
// Rates for the up-front quote, from the current settings.
function quoteRates() {
  const t = priceTable(settings.ai.image.model);
  const k = settings.batch ? 0.5 : 1;
  return { plan: RATES.plan, image: { low: t.low * k, medium: t.medium * k, high: t.high * k } };
}

// Grouped <select> of product types.
function typeSelect(value, attrs = {}) {
  const sel = h("select", attrs, h("option", { value: "Auto" }, "Auto — detect from the reference"),
    ...PRODUCT_TYPES.map(([group, list]) => h("optgroup", { label: group }, ...list.map((t) => h("option", { value: t }, t)))));
  sel.value = value || "Auto";
  return sel;
}

let settings = loadSettings();
let aiKeys = { openai: "", gemini: "", fal: "", ...(loadKeys() || {}) };
const aiPayload = () => ({ keys: aiKeys, text: settings.ai.text, image: settings.ai.image });
const STATUS_LABEL = { needsref: "Needs reference", review: "Review blueprint", batch: "In batch", queued: "Queued", researching: "Researching…", generating: "Generating…", qa: "Checking…", exporting: "Exporting…", done: "Draft built", partial: "Needs fix", failed: "Failed", canceled: "Canceled" };
const statusPill = (p) => (p.ready && p.status === "done" ? h("span", { class: "pill done" }, "Ready to publish") : h("span", { class: `pill ${p.status === "review" ? "queued" : p.status === "needsref" ? "partial" : p.status}` }, STATUS_LABEL[p.status] || p.status));
const state = { products: [], running: false, paused: false, inputTab: "single", staged: [] };
const busyPages = new Set();

// ---------- tiny DOM helper (text only, never innerHTML with AI text) ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const $ = (id) => document.getElementById(id);
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2600);
}
function copy(text) {
  navigator.clipboard?.writeText(text).then(() => toast("Copied"), () => toast("Copy failed"));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

// ---------- API ----------
async function api(path, body) {
  const r = await fetch(`/api/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-app-password": settings.password || "" },
    body: JSON.stringify({ ...body, ai: aiPayload() }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(data.error || `Server error ${r.status}`);
    e.status = r.status;
    throw e;
  }
  return data;
}
const temporary = (e) => !e.status || e.status === 429 || e.status >= 500;
async function withRetry(fn, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!temporary(e) || i === tries - 1) break;
      await sleep(2500 * (i + 1) * (e.status === 429 ? 3 : 1));
    }
  }
  throw last;
}

// Pad the generated image onto an exact 1414×2000 white A4 page.
async function toA4Page(b64) {
  const img = await loadImage(`data:image/png;base64,${b64}`);
  const c = document.createElement("canvas");
  c.width = PAGE_W;
  c.height = PAGE_H;
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, PAGE_W, PAGE_H);
  const s = Math.min(PAGE_W / img.naturalWidth, PAGE_H / img.naturalHeight);
  const w = img.naturalWidth * s;
  const hh = img.naturalHeight * s;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, (PAGE_W - w) / 2, (PAGE_H - hh) / 2, w, hh);
  return c.toDataURL("image/png");
}

// ---------- page image cache (avoids reloading from IndexedDB on every redraw) ----------
const imgCache = new Map();
async function getPageImage(key) {
  if (imgCache.has(key)) return imgCache.get(key);
  const src = await store.getImage(key);
  if (src) imgCache.set(key, src);
  return src;
}

// ---------- persistence ----------
async function save(p) {
  p.updatedAt = Date.now();
  await store.saveProduct(p);
}
function newProduct(it) {
  return {
    id: uid(), title: it.title, link: it.link, grade: it.grade || "", type: it.type || settings.productType || "Auto",
    pageCount: Math.min(Math.max(Number(it.pages) || Number(settings.pageCount) || 16, 6), 40), quality: settings.quality,
    printStyle: settings.printStyle || "color", coverHigh: settings.coverHigh !== false,
    batch: settings.batch ? { mode: true } : null,
    status: "queued", stage: "Queued", plan: null, scrape: null, pageStatus: {}, pageErrors: {},
    approved: {}, attempts: {}, qa: null, exports: null, usage: { plans: 0, images: 0 },
    error: "", createdAt: Date.now(), updatedAt: Date.now(),
  };
}

// ---------- queue ----------
const ACTIVE = ["queued", "researching", "generating", "qa", "exporting"];

async function runQueue() {
  if (state.running) return;
  state.running = true;
  state.paused = false;
  render();
  try {
    for (;;) {
      if (state.paused) break;
      const p = state.products.find((x) => ACTIVE.includes(x.status));
      if (!p) break;
      await processProduct(p);
    }
  } finally {
    state.running = false;
    render();
  }
}

function setStage(p, status, stage) {
  p.status = status;
  p.stage = stage;
  render();
}

async function processProduct(p) {
  try {
    if (!p.plan) {
      const base = { title: p.title, link: p.link, pageCount: p.pageCount, productType: p.type || "Auto", printStyle: p.printStyle || "color", focus: [p.grade && `Grade level: ${p.grade}`, settings.focus].filter(Boolean).join(" — "), notes: p.refNotes || "" };
      // Step 1: study the reference (its page, preview pictures and the author's notes).
      if (!p.analysis) {
        setStage(p, "researching", "Studying the reference: concept, activities, structure");
        await save(p);
        const r1 = await withRetry(async () => api("analyze", { ...base, step: "analysis", images: await refImages(p), titleOnly: !!p.titleOnly }));
        if (p.canceled) return finishInterrupted(p);
        p.scrape = r1.scrape;
        if (r1.needsReference) {
          setStage(p, "needsref", "Morbook could not read the reference. Add its description or preview screenshots, then click Analyze.");
          await save(p);
          return;
        }
        p.analysis = r1.analysis;
        p.textUsed = r1.used;
        p.usage.plans++;
        await save(p);
      }
      // Step 2: plan the new product on the reference's concept.
      setStage(p, "researching", "Planning the new product on the reference's concept");
      await save(p);
      const res = await withRetry(() => api("analyze", { ...base, step: "plan", analysis: p.analysis }));
      if (p.canceled) return finishInterrupted(p);
      p.plan = res.plan;
      p.plan.analysis = p.analysis;
      p.textUsed = res.used;
      p.usage.plans++;
      await save(p);
    }

    if (isCodePlan(p) && settings.reviewBlueprint !== false && !p.blueprintApproved) {
      setStage(p, "review", "Blueprint ready — review and edit it, then click Build pages");
      await save(p);
      return;
    }

    if (p.batch?.mode && !p.batch.done && usesOpenAIImages() && (p.batch.id || batchPages(p).length)) {
      if (!p.batch.id) await submitBatch(p);
      setStage(p, "batch", "Waiting for OpenAI batch (−50%) — results within 24h, usually sooner");
      await save(p);
      return;
    }

    setStage(p, "generating", "Generating pages");
    await generatePending(p);
    if (p.canceled || state.paused) return finishInterrupted(p);

    setStage(p, "qa", "Quality check");
    await runQA(p);
    if (p.canceled || state.paused) return finishInterrupted(p);

    if (settings.autoExport !== false) {
      setStage(p, "exporting", "Building PDF & ZIP");
      await exportProduct(p);
    }
    const failed = failedPages(p);
    const qaOk = p.qa?.ok;
    const exportOk = settings.autoExport === false || (p.exports && p.exports.ok);
    if (!failed.length && qaOk && exportOk) setStage(p, "done", "Draft built — review every page, rewrite the listing, then finish the checklist");
    else setStage(p, "partial", failed.length ? `${failed.length} page(s) failed` : !qaOk ? "QA found problems" : "Export problem");
    await autoDownload(p);
  } catch (e) {
    p.error = e.message;
    setStage(p, "failed", `Failed: ${e.message}`);
  }
  await save(p);
}

async function finishInterrupted(p) {
  if (p.canceled) setStage(p, "canceled", "Canceled");
  else setStage(p, "queued", "Paused — will resume");
  await save(p);
}

function failedPages(p) {
  return (p.plan?.pages || []).filter((pg) => p.pageStatus[pg.n] !== "done").map((pg) => pg.n);
}

async function generatePending(p) {
  const todo = (p.plan?.pages || []).filter((pg) => p.pageStatus[pg.n] !== "done");
  let i = 0;
  const conc = Math.min(Math.max(Number(settings.concurrency) || 2, 1), 4);
  const worker = async () => {
    while (i < todo.length) {
      if (state.paused || p.canceled) return;
      const pg = todo[i++];
      await generatePage(p, pg);
    }
  };
  await Promise.all(Array.from({ length: conc }, worker));
}

async function generatePage(p, pg, opts = {}) {
  const key = `${p.id}:${pg.n}`;
  if (busyPages.has(key)) return;
  busyPages.add(key);
  p.pageStatus[pg.n] = "working";
  delete p.pageErrors[pg.n];
  render();
  try {
    if (pg.layout) await makeCodePage(p, pg, opts);
    else {
      // Older products: the whole page is one AI image.
      const quality = pg.kind === "cover" && p.coverHigh ? "high" : p.quality || settings.quality;
      const res = await withRetry(() => api("image", { prompt: pg.prompt, quality }));
      p.usage.images++;
      p.usage.cost = (p.usage.cost || 0) + imageCost(res.used?.provider, quality, res.used?.model);
      p.imageUsed = res.used;
      const page = await toA4Page(res.b64);
      await store.putImage(key, page);
      imgCache.set(key, page);
    }
    p.pageStatus[pg.n] = "done";
    p.approved[pg.n] = false;
    if (p.exports) p.exports.stale = true;
  } catch (e) {
    p.pageStatus[pg.n] = "error";
    p.pageErrors[pg.n] = e.message;
  } finally {
    busyPages.delete(key);
    await save(p);
    render();
  }
}

// ---------- pages drawn in code ----------
const GRADABLE = GRADED;
const isCodePlan = (p) => p.plan?.mode === "code";
const artKey = (p, n) => `${p.id}:${n}:art`;
const b64ToSrc = (b64) => `data:image/${b64.startsWith("/9j/") ? "jpeg" : "png"};base64,${b64}`;

let fontsReady = null;
function ensureFonts() {
  fontsReady ||= Promise.all([
    document.fonts.load('62px "Poetsen One"'),
    document.fonts.load('700 62px "Fredoka"'),
    document.fonts.load('62px "Patrick Hand"'),
    document.fonts.load('62px "Chewy"'),
    document.fonts.load('800 62px "Baloo 2"'),
    document.fonts.load('62px "Luckiest Guy"'),
    document.fonts.load("800 34px Nunito"),
    document.fonts.load("700 34px Nunito"),
  ]).catch(() => {});
  return fontsReady;
}

// The pages an answer-key page covers (split evenly when there are several key pages).
function keySourcesFor(p, pg) {
  if (pg.layout !== "answer_key") return [];
  const sources = p.plan.pages.filter((x) => GRADABLE.includes(x.layout));
  const keys = p.plan.pages.filter((x) => x.layout === "answer_key");
  const per = Math.ceil(sources.length / Math.max(keys.length, 1));
  const i = keys.indexOf(pg);
  return sources.slice(i * per, (i + 1) * per);
}

async function makeCodePage(p, pg, { newArt = false, newPuzzle = false } = {}) {
  await ensureFonts();
  if (newPuzzle) pg.seed = (Math.imul(pg.seed || pg.n, 2654435761) + 97) >>> 0;
  let art = null;
  if (NEEDS_ART.has(pg.layout)) {
    let src = newArt ? null : await store.getImage(artKey(p, pg.n));
    if (!src) {
      const cover = pg.layout === "cover";
      const quality = cover && p.coverHigh ? "high" : p.quality || settings.quality;
      const shape = cover ? "square" : "portrait";
      const res = await withRetry(() => api("image", { prompt: pg.prompt, quality, shape }));
      p.usage.images++;
      p.usage.cost = (p.usage.cost || 0) + imageCost(res.used?.provider, quality, res.used?.model, false, shape);
      p.imageUsed = res.used;
      src = b64ToSrc(res.b64);
      await store.putImage(artKey(p, pg.n), src);
    }
    art = await loadImage(src);
  }
  const page = renderPage(pg, { palette: paletteOf(p.plan), plan: p.plan, art, keyPages: keySourcesFor(p, pg), printStyle: p.printStyle });
  const key = `${p.id}:${pg.n}`;
  await store.putImage(key, page);
  imgCache.set(key, page);
}

// Answer keys follow the puzzle and question pages, so redraw them after a change.
async function redrawKeys(p) {
  for (const pg of p.plan.pages.filter((x) => x.layout === "answer_key")) {
    if (p.pageStatus[pg.n] === "done") await makeCodePage(p, pg);
  }
}

// ---------- batch mode (OpenAI Batch API: half price, same model and quality) ----------
function usesOpenAIImages() {
  const pref = settings.ai.image.provider;
  if (pref === "openai") return true;
  if (pref === "fal") return false;
  return !!aiKeys.openai || !aiKeys.fal; // auto: OpenAI key, or the server's keys
}

function batchPages(p) {
  const todo = p.plan.pages.filter((pg) => p.pageStatus[pg.n] !== "done");
  return isCodePlan(p) ? todo.filter((pg) => NEEDS_ART.has(pg.layout)) : todo;
}

async function submitBatch(p) {
  const pages = batchPages(p);
  if (!pages.length) {
    p.batch.done = true;
    return;
  }
  setStage(p, "researching", `Sending ${pages.length} pages to OpenAI batch`);
  const res = await withRetry(() =>
    api("batch", { action: "create", pages: pages.map((pg) => ({ n: pg.n, prompt: pg.prompt, shape: isCodePlan(p) && pg.layout === "cover" ? "square" : "portrait", quality: pg.kind === "cover" && p.coverHigh ? "high" : p.quality || settings.quality })) })
  );
  p.batch = { ...p.batch, id: res.id, model: res.model, status: res.status, submittedAt: Date.now(), pages: pages.map((pg) => pg.n) };
  for (const pg of pages) p.pageStatus[pg.n] = "batch";
  await save(p);
}

let polling = false;
async function pollBatches() {
  if (polling) return;
  polling = true;
  try {
    for (const p of state.products.filter((x) => x.status === "batch" && x.batch?.id && !x.batch.done)) {
      try {
        await checkBatch(p);
      } catch (e) {
        p.stage = `Batch check failed: ${e.message}`;
        await save(p);
        render();
      }
    }
  } finally {
    polling = false;
  }
}

const checking = new Set();
async function checkBatch(p) {
  if (checking.has(p.id) || p.status !== "batch" || p.batch?.done) return;
  checking.add(p.id);
  try {
    await checkBatchOnce(p);
  } finally {
    checking.delete(p.id);
  }
}

async function checkBatchOnce(p) {
  const st = await api("batch", { action: "status", id: p.batch.id });
  p.batch.status = st.status;
  const c = st.counts;
  p.stage = `OpenAI batch: ${st.status.replace("_", " ")}${c && c.total ? ` (${c.completed || 0}/${c.total})` : ""}`;
  const finished = ["completed", "failed", "expired", "cancelled"].includes(st.status);
  if (finished && st.outputFileId) await importBatch(p, st.outputFileId);
  if (finished) {
    for (const n of p.batch.pages || []) if (p.pageStatus[n] === "batch") p.pageStatus[n] = "pending";
    p.batch.done = true;
    const left = (p.batch.pages || []).filter((n) => p.pageStatus[n] === "error").length;
    for (const n of p.batch.pages || []) if (p.pageStatus[n] === "error") p.pageStatus[n] = "pending";
    setStage(p, "queued", left ? `Batch ${st.status}: ${left} picture(s) will be made now at the normal price` : "Batch received — drawing pages");
    await save(p);
    runQueue();
    return;
  }
  await save(p);
  render();
}

async function importBatch(p, fileId) {
  let skip = 0;
  while (skip !== null) {
    const r = await withRetry(() => api("batch", { action: "results", fileId, skip, limit: 4 }));
    for (const it of r.items) {
      if (!it.n) continue;
      if (it.b64 && isCodePlan(p)) {
        // Code-made book: the batch gives the illustration; the page is drawn afterwards.
        await store.putImage(artKey(p, it.n), b64ToSrc(it.b64));
        const pg = p.plan.pages.find((x) => x.n === it.n);
        const quality = pg?.kind === "cover" && p.coverHigh ? "high" : p.quality;
        p.pageStatus[it.n] = "pending";
        p.usage.images++;
        p.usage.cost = (p.usage.cost || 0) + imageCost("openai", quality, p.batch.model, true, pg?.layout === "cover" ? "square" : "portrait");
        p.imageUsed = { provider: "openai", model: `${p.batch.model} (batch)` };
      } else if (it.b64) {
        const page = await toA4Page(it.b64);
        const key = `${p.id}:${it.n}`;
        await store.putImage(key, page);
        imgCache.set(key, page);
        const pg = p.plan.pages.find((x) => x.n === it.n);
        const quality = pg?.kind === "cover" && p.coverHigh ? "high" : p.quality;
        p.pageStatus[it.n] = "done";
        p.approved[it.n] = false;
        p.usage.images++;
        p.usage.cost = (p.usage.cost || 0) + imageCost("openai", quality, p.batch.model, true);
        p.imageUsed = { provider: "openai", model: `${p.batch.model} (batch)` };
      } else {
        p.pageStatus[it.n] = "error";
        p.pageErrors[it.n] = it.error;
      }
    }
    skip = r.next;
    await save(p);
    render();
  }
}

async function cancelBatchProduct(p) {
  try {
    await api("batch", { action: "cancel", id: p.batch.id });
  } catch (e) {
    toast(e.message);
  }
  for (const n of p.batch.pages || []) if (p.pageStatus[n] === "batch") p.pageStatus[n] = "pending";
  p.batch.done = true;
  setStage(p, "canceled", "Batch canceled");
  await save(p);
}

// ---------- QA ----------
async function runQA(p, allowFix = true) {
  const pages = p.plan?.pages || [];
  const results = {};
  const hashes = {};
  for (const pg of pages) {
    const src = await store.getImage(`${p.id}:${pg.n}`);
    const r = await checkPage(src);
    results[pg.n] = r;
    if (r.hash) hashes[pg.n] = r.hash;
  }
  const dups = findDuplicates(hashes);
  for (const [a, b] of dups) {
    results[b].ok = false;
    if (!results[b].problems.some((x) => x.startsWith("same image as")))
      results[b].problems.push(`same image as page ${a}`);
  }
  const bad = pages.filter((pg) => !results[pg.n].ok);
  if (allowFix && bad.length) {
    for (const pg of bad) {
      p.attempts[pg.n] = (p.attempts[pg.n] || 0) + 1;
      if (p.attempts[pg.n] > 2) continue;
      p.pageStatus[pg.n] = "pending";
      setStage(p, "qa", `QA: regenerating page ${pg.n}`);
      await generatePage(p, pg);
    }
    return runQA(p, false);
  }
  const order = pages.every((pg, i) => pg.n === i + 1);
  p.qa = {
    at: Date.now(),
    ok: bad.length === 0 && order && pages.length === p.pageCount,
    pageCountOk: pages.length === p.pageCount,
    orderOk: order,
    pages: Object.fromEntries(pages.map((pg) => [pg.n, results[pg.n].problems])),
    duplicates: dups,
  };
  await save(p);
}

// ---------- export ----------
async function exportProduct(p) {
  const pdfA4 = await buildPdf(p, "a4");
  const pdfLetter = await buildPdf(p, "letter");
  const a4Check = await checkPdf(pdfA4);
  const letterCheck = await checkPdf(pdfLetter);
  let thumbs = [];
  try {
    thumbs = await buildThumbnails(p, { scene: await deskScene(p) });
  } catch (e) {
    console.warn("Preview images failed", e);
    thumbs = [];
  }
  let previewPdf = null;
  try {
    previewPdf = await buildPdf(p, "letter", { only: previewPages(p.plan) });
    await store.putImage(`${p.id}:previewPdf`, previewPdf);
    fileCache.set(`${p.id}:previewPdf`, previewPdf);
  } catch (e) {
    console.warn("Preview PDF failed", e);
  }
  const report = productionReport(p, { a4Check, letterCheck, thumbs: thumbs.length });
  let pptx = null;
  if (isCodePlan(p)) {
    try {
      pptx = await buildEditable(p);
      await store.putImage(`${p.id}:pptx`, pptx);
      fileCache.set(`${p.id}:pptx`, pptx);
    } catch (e) {
      console.warn("Editable export failed", e);
    }
  }
  const zip = await buildZip(p, { pdfA4: a4Check.ok ? pdfA4 : null, pdfLetter: letterCheck.ok ? pdfLetter : null, thumbs, report, aiUse: aiUseReport(p), pptx, previewPdf });
  const zipCheck = await checkZip(zip.blob, zip.expected);
  await store.putImage(`${p.id}:pdfA4`, pdfA4);
  await store.putImage(`${p.id}:pdfLetter`, pdfLetter);
  await store.putImage(`${p.id}:zip`, zip.blob);
  fileCache.set(`${p.id}:pdfA4`, pdfA4);
  fileCache.set(`${p.id}:pdfLetter`, pdfLetter);
  fileCache.set(`${p.id}:zip`, zip.blob);
  for (let i = 0; i < thumbs.length; i++) await store.putImage(`${p.id}:thumb${i}`, thumbs[i].src);
  p.exports = {
    at: Date.now(), stale: false, zipName: zip.name, thumbs: thumbs.length,
    pdfA4: a4Check, pdfLetter: letterCheck, zip: zipCheck, pptx: !!pptx, previewPdf: !!previewPdf,
    ok: a4Check.ok && letterCheck.ok && zipCheck.ok,
  };
  await save(p);
}

// Desk photo behind the preview images: one AI picture with no paper and no text, made once per
// product. The pages shown on it are the real pages. Falls back to a desk drawn in code.
async function deskScene(p) {
  if (settings.deskPhoto === false || !isCodePlan(p)) return null;
  let src = await store.getImage(`${p.id}:scene`);
  if (!src) {
    try {
      const res = await withRetry(() => api("image", { prompt: scenePrompt(p.plan), quality: "medium", shape: "square" }));
      p.usage.images++;
      p.usage.cost = (p.usage.cost || 0) + imageCost(res.used?.provider, "medium", res.used?.model, false, "square");
      src = b64ToSrc(res.b64);
      await store.putImage(`${p.id}:scene`, src);
      p.sceneUsed = true;
    } catch (e) {
      console.warn("Desk photo failed, drawing the desk instead", e);
      return null;
    }
  }
  return loadImage(src);
}

// Editable PowerPoint: one slide per page, design as background, every text in a text box.
async function buildEditable(p) {
  await ensureFonts();
  const slides = [];
  for (const pg of p.plan.pages) {
    if (pg.layout && p.pageStatus[pg.n] === "done") {
      let art = null;
      if (NEEDS_ART.has(pg.layout)) {
        const src = await store.getImage(artKey(p, pg.n));
        if (src) art = await loadImage(src);
      }
      slides.push(renderEditable(pg, { palette: paletteOf(p.plan), plan: p.plan, art, keyPages: keySourcesFor(p, pg), printStyle: p.printStyle }));
    } else {
      const src = await getPageImage(`${p.id}:${pg.n}`);
      if (src) slides.push({ bg: src, texts: [] });
    }
  }
  return buildPptx(slides, { title: p.plan?.seo?.title || p.plan?.product?.title || p.title });
}

function productionReport(p, extra) {
  const pl = p.plan || {};
  const lines = [
    `MORBOOK PRODUCTION REPORT — ${new Date().toISOString()}`,
    `Reference: ${p.title}`,
    `URL: ${p.link}`,
    `Reference page read: ${p.scrape?.ok ? "yes" : `no (${p.scrape?.reason || "unknown"})`}`,
    "",
    `Product: ${pl.product?.title || ""}`,
    `SEO title: ${pl.seo?.title || ""} (${(pl.seo?.title || "").length}/75)`,
    `Pages planned: ${pl.pages?.length || 0} / requested ${p.pageCount}`,
    `Pages generated: ${(pl.pages || []).filter((pg) => p.pageStatus[pg.n] === "done").length}`,
    `Pages approved by you: ${Object.values(p.approved).filter(Boolean).length}`,
    `Page size: ${PAGE_W}×${PAGE_H} px (A4 portrait). Source images are generated at 1024×1536 and placed on the A4 page.`,
    "",
    "QA (automatic checks):",
    `- Page count correct: ${p.qa?.pageCountOk ? "yes" : "no"}`,
    `- Page order correct: ${p.qa?.orderOk ? "yes" : "no"}`,
    `- Near-duplicate pages: ${p.qa?.duplicates?.length ? p.qa.duplicates.map((d) => d.join("&")).join(", ") : "none found"}`,
    ...Object.entries(p.qa?.pages || {}).filter(([, v]) => v.length).map(([n, v]) => `- Page ${n}: ${v.join("; ")}`),
    `- A4 PDF valid: ${extra.a4Check.ok ? "yes" : extra.a4Check.problem}`,
    `- US Letter PDF valid: ${extra.letterCheck.ok ? "yes" : extra.letterCheck.problem}`,
    `- Preview images: ${extra.thumbs}`,
    "",
    "NOT checked automatically (needs your review before publishing):",
    "- Spelling and wording inside the page images",
    "- Correctness of activity answers drawn in the images vs the answer key",
    "- Originality versus the reference product's artwork",
    "- TPT subject/tag taxonomy names",
    "",
    `Estimated AI cost: $${estimateCost(p, RATES).toFixed(2)} (estimate, not a bill)`,
    "Status labels: pages are CREATED and INSPECTED by automatic checks; nothing is VERIFIED until you review it.",
  ];
  return lines.join("\n");
}

// What AI did and what the author changed, for TPT's AI policy and future disclosure.
function aiUseReport(p) {
  const pl = p.plan || {};
  const edited = p.edited || {};
  const pages = pl.pages || [];
  const lines = [
    `AI USE REPORT — ${pl.product?.title || p.title}`,
    `Made with Morbook on ${new Date().toISOString().slice(0, 10)}`,
    "",
    `Planning: an AI model (${p.textUsed ? `${p.textUsed.provider} ${p.textUsed.model}` : "text AI"}) drafted the product plan, the page content, the title and the description.`,
    `Pages: every page is laid out and typeset by Morbook's code (text, puzzles, answer keys). Word searches, mazes and answer keys are generated by code, not by AI.`,
    `Illustrations: ${pages.filter((pg) => NEEDS_ART.has(pg.layout)).length} picture(s) made by an AI image model (${p.imageUsed ? p.imageUsed.model : "image AI"}): cover art and coloring line art.`,
    `Preview images: built by Morbook's code from the real pages${p.sceneUsed ? "; the desk background behind them is one AI photo with no text" : ", on a desk drawn in code"}.`,
    "",
    "Page by page:",
    ...pages.map((pg) => `- Page ${pg.n} (${pg.layout || pg.kind}): ${pg.layout ? "drawn in code" : "AI image"}${NEEDS_ART.has(pg.layout) ? " + AI illustration" : ""}; content ${edited[pg.n] ? "EDITED BY YOU" : "AI draft, not edited"}`),
    "",
    `Listing title: ${pl.seo?.authorEdited ? "rewritten by you" : "AI draft — NOT rewritten yet"}`,
    `Listing description: ${pl.descriptionEdited ? "rewritten by you" : "AI draft — NOT rewritten yet"}`,
    "",
    "TPT's AI policy (Nov 2026) prohibits resources that are entirely or substantially AI-generated, covers or thumbnails that are entirely AI-generated, titles and descriptions pasted from AI, and large volumes of low-effort AI resources. Your instructional design, content and voice must be your own. Review and edit everything before publishing, and disclose AI use when TPT asks for it.",
  ];
  return lines.join("\n");
}

// ---------- input handling ----------
async function addItems(items, start = true) {
  const { ok, rejected } = validateBatch(items, state.products);
  for (const it of ok) {
    const p = newProduct(it);
    if (it.notes) p.refNotes = String(it.notes).slice(0, 6000);
    if (it.files?.length) await saveRefImages(p, it.files);
    state.products.push(p);
    await save(p);
  }
  if (rejected.length) toast(`${ok.length} added, ${rejected.length} skipped (${[...new Set(rejected.map((r) => r.reason))].join(", ")})`);
  else if (ok.length) toast(`${ok.length} product(s) added`);
  render();
  if (start && ok.length) runQueue();
  return { ok, rejected };
}

async function loadSheetFile(file) {
  if (/\.csv$/i.test(file.name) || file.type === "text/csv") return rowsToProducts(parseCSV(await file.text()));
  if (/\.xlsx?$/i.test(file.name)) {
    if (!window.XLSX) {
      await new Promise((res, rej) => {
        const s = document.createElement("script");
        s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
        s.onload = res;
        s.onerror = () => rej(new Error("Could not load the Excel reader"));
        document.head.append(s);
      });
    }
    const wb = window.XLSX.read(await file.arrayBuffer(), { type: "array" });
    const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "" });
    return rowsToProducts(rows);
  }
  throw new Error("Use a .csv, .xlsx or .xls file");
}

// ---------- rendering ----------
let renderQueued = false;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    draw();
  });
}

const TITLES = { dashboard: "Dashboard", products: "My Products", new: "New Production", settings: "AI Settings", product: "Product" };

function route() {
  const hsh = location.hash || "#/";
  if (hsh.startsWith("#/p/")) return { name: "product", id: hsh.slice(4) };
  const name = hsh.replace(/^#\/?/, "") || "dashboard";
  return { name: TITLES[name] ? name : "dashboard" };
}

function drawChrome(r) {
  $("pageTitle").textContent = TITLES[r.name];
  document.querySelectorAll(".nav").forEach((a) => a.classList.toggle("active", a.dataset.route === (r.name === "product" ? "products" : r.name)));
  const t = connection("text");
  const i = connection("image");
  $("aiChip").replaceChildren(
    ...[
      h("span", { class: `dot ${t && i ? "on" : "off"}` }),
      t && i ? `${NAMES[t]} text · ${NAMES[i]} images` : "Connect AI keys",
      state.running ? h("span", { class: "muted" }, state.paused ? " · pausing…" : " · running") : null,
    ].filter(Boolean)
  );
  document.body.classList.toggle("dark", !!settings.dark);
  $("darkBtn").classList.toggle("on", !!settings.dark);
}

function draw() {
  const r = route();
  drawChrome(r);
  const app = $("app");
  const scroll = window.scrollY;
  let view;
  if (r.name === "product") {
    const p = state.products.find((x) => x.id === r.id);
    view = p ? productView(p) : h("div", { class: "card empty" }, "Product not found.");
  } else if (r.name === "products") view = queueCard();
  else if (r.name === "new") view = h("div", {}, inputCard(), connectionsHint());
  else if (r.name === "settings") view = settingsView();
  else view = dashboard();
  app.replaceChildren(view);
  window.scrollTo(0, scroll);
}

const NAMES = { openai: "OpenAI", gemini: "Gemini", fal: "fal.ai" };
// Which provider the app will use (user key first; server keys are unknown to the browser).
function connection(kind) {
  const pref = settings.ai[kind].provider;
  const order = kind === "text" ? ["openai", "gemini"] : ["openai", "fal"];
  const list = pref === "auto" ? order : [pref];
  return list.find((p) => aiKeys[p]) || null;
}

function connectionsHint() {
  if (connection("text") && connection("image")) return null;
  return h("div", { class: "warn" }, "No API key saved in AI Settings yet. Production will only work if keys are set on the server (Vercel). ", h("a", { href: "#/settings" }, "Open AI Settings"));
}


const ICON_BG = ["linear-gradient(135deg,#7b5cd6,#4a3aa7)", "linear-gradient(135deg,#f2a541,#eb6834)", "linear-gradient(135deg,#3fbf9b,#2b7de0)", "linear-gradient(135deg,#4a3aa7,#eb6834)"];

function recentItem(p, i) {
  const ico = h("div", { class: "rico", style: `background:${ICON_BG[i % ICON_BG.length]}` }, "📝");
  const cover = p.plan?.pages?.find((pg) => p.pageStatus[pg.n] === "done");
  if (cover) getPageImage(`${p.id}:${cover.n}`).then((src) => src && ico.replaceChildren(h("img", { src, alt: "" })));
  const total = p.plan?.pages?.length;
  return h("a", { class: "ritem", href: `#/p/${p.id}` }, ico,
    h("div", { class: "grow" }, h("div", { class: "rt" }, p.plan?.product?.title || p.title),
      h("div", { class: "muted" }, [p.plan?.product?.gradeLevel || p.grade, total ? `${total}pg` : null, p.stage].filter(Boolean).join(" · "))),
    statusPill(p));
}

function dashboard() {
  const P = state.products;
  const pagesPlanned = P.reduce((s, p) => s + (p.plan?.pages?.length || 0), 0);
  const pagesDone = P.reduce((s, p) => s + Object.values(p.pageStatus).filter((v) => v === "done").length, 0);
  const approved = P.reduce((s, p) => s + Object.values(p.approved).filter(Boolean).length, 0);
  const pdfs = P.reduce((s, p) => s + (p.exports?.pdfA4?.ok ? 1 : 0) + (p.exports?.pdfLetter?.ok ? 1 : 0), 0);
  const zips = P.filter((p) => p.exports?.zip?.ok).length;
  const cost = P.reduce((s, p) => s + estimateCost(p, RATES), 0);
  const recent = [...P].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, 6);

  const provRow = (kind, label) => {
    const c = connection(kind);
    return h("div", { class: "provider" },
      h("span", { class: `dot ${c ? "on" : "off"}` }),
      h("div", { class: "grow" }, h("b", {}, label), h("div", { class: "muted" }, c ? `${NAMES[c]} · ${settings.ai[kind].model || "default model"}` : "Not connected")),
      h("a", { class: "btn small", href: "#/settings" }, c ? "Change" : "Connect"));
  };

  return h("div", {},
    h("div", { class: "stats" },
      stat("Products submitted", P.length),
      stat("Processing", P.filter((p) => (ACTIVE.includes(p.status) && p.status !== "queued") || p.status === "batch").length),
      stat("Completed", P.filter((p) => p.status === "done").length),
      stat("Failed / needs fix", P.filter((p) => ["failed", "partial", "needsref"].includes(p.status)).length),
      stat("Pages planned", pagesPlanned),
      stat("Pages generated", pagesDone),
      stat("Pages approved", approved),
      stat("PDF files", pdfs),
      stat("ZIP packages", zips),
      stat("Est. AI cost", `$${cost.toFixed(2)}`),
    ),
    h("div", { class: "cols" },
      h("div", { class: "card" },
        h("div", { class: "row", style: "margin-bottom:10px" }, h("h2", { class: "grow" }, "Recent products"), h("a", { href: "#/products", class: "muted", style: "font-weight:800;color:var(--brand)" }, "View all →")),
        recent.length ? h("div", { class: "recent" }, recent.map(recentItem)) : h("div", { class: "empty" }, "No products yet. ", h("a", { href: "#/new" }, "Start a production"))),
      h("div", { class: "card" },
        h("h2", { style: "margin-bottom:6px" }, "AI connections"),
        provRow("text", "Plan, SEO & text"),
        provRow("image", "Covers & pages"),
        h("div", { class: "note", style: "margin-top:12px" }, "Production keeps running while this tab is open. If you close it, click Start / resume in My Products to continue."))),
  );
}

function stat(label, value) {
  return h("div", { class: "card stat" }, h("div", { class: "l" }, label), h("div", { class: "v" }, String(value)));
}

let inputEl = null;
let inputElTab = null;
function inputCard() {
  if (inputEl && inputElTab === state.inputTab) return inputEl;
  inputElTab = state.inputTab;
  inputEl = buildInputCard();
  return inputEl;
}

function buildInputCard() {
  const tabs = [["single", "Single product"], ["bulk", "Bulk list"], ["file", "CSV / Excel"]];
  const body = h("div", {});
  if (state.inputTab === "single") {
    const t = h("input", { type: "text", placeholder: "Product title" });
    const u = h("input", { type: "text", placeholder: "https://www.teacherspayteachers.com/Product/..." });
    const g = h("input", { type: "text", placeholder: "Optional, e.g. Grades 3-5" });
    const ty = typeSelect(settings.productType, { "data-field": "type" });
    const pages = h("input", { type: "number", min: "6", max: "40", value: settings.pageCount, "data-field": "pages" });
    const quote = h("span", { class: "muted" });
    const ref = refFields();
    const refBox = h("details", { style: "margin-top:12px" }, h("summary", {}, "Reference details (optional — use it when TPT blocks the page)"), h("div", { style: "margin-top:10px" }, ref.el));
    const updQuote = () => {
      const n = Math.min(Math.max(Number(pages.value) || 16, 6), 40);
      quote.textContent = `≈ $${quoteBook(n, 0).toFixed(2)} (workbook) to $${quoteBook(n, n - 2).toFixed(2)} (all coloring pages) · pages drawn in code, AI only for cover art and coloring pictures · ${settings.ai.image.model || DEFAULT_IMAGE_MODEL}${settings.batch ? " · batch −50%" : ""}`;
    };
    pages.oninput = updQuote;
    updQuote();
    body.append(
      h("div", { class: "two" }, h("label", { class: "f" }, "Reference product title", t), h("label", { class: "f" }, "TPT reference URL", u)),
      h("div", { style: "display:grid;grid-template-columns:2fr 1fr 1fr;gap:16px;margin-top:10px" },
        h("label", { class: "f" }, "Product type", ty), h("label", { class: "f" }, "Number of pages", pages), h("label", { class: "f" }, "Grade level", g)),
      h("div", { class: "row", style: "margin-top:14px" },
        h("button", { class: "btn primary big", onclick: async () => { const r = await addItems([{ title: t.value.trim(), link: u.value.trim(), grade: g.value.trim(), type: ty.value, pages: Number(pages.value), notes: ref.notes.value.trim(), files: ref.files.files }]); if (r.ok.length) { inputEl = null; location.hash = "#/products"; } } }, "Start production"),
        quote),
      refBox,
    );
  } else if (state.inputTab === "bulk") {
    const ta = h("textarea", { placeholder: "One product per line (page count optional):\nTitle | https://www.teacherspayteachers.com/Product/... | 20\nhttps://www.teacherspayteachers.com/Product/... (title taken from the link)" });
    const bty = typeSelect(settings.productType);
    const list = h("div", {});
    const drawStaged = () => {
      list.replaceChildren(
        ...state.staged.map((it, i) =>
          h("div", { class: "row", style: "border-bottom:1px solid var(--line);padding:6px 0" },
            h("div", { class: "grow" }, h("b", {}, it.title || "(no title)"), h("div", { class: "muted" }, it.link || "no link")),
            h("label", { class: "row muted", style: "gap:6px" }, "Pages", h("input", { type: "number", min: "6", max: "40", value: it.pages || settings.pageCount, style: "width:80px", oninput: (e) => { it.pages = Number(e.target.value); } })),
            h("button", { class: "btn small", onclick: () => { state.staged.splice(i, 1); drawStaged(); } }, "Remove")))
      );
    };
    drawStaged();
    body.append(
      h("label", { class: "f", style: "margin-bottom:10px;max-width:420px" }, "Product type for this list", bty),
      ta,
      h("div", { class: "row", style: "margin-top:10px" },
        h("button", { class: "btn", onclick: () => { state.staged.push(...parseBulk(ta.value)); ta.value = ""; drawStaged(); } }, "Add to list"),
        h("button", { class: "btn primary", onclick: async () => { const r = await addItems(state.staged.map((it) => ({ ...it, type: it.type || bty.value }))); state.staged = []; if (r.ok.length) location.hash = "#/products"; else render(); } }, "Start all products"),
        h("span", { class: "muted" }, "Duplicates and non-TPT links are skipped automatically.")),
      list,
    );
  } else {
    const f = h("input", { type: "file", accept: ".csv,.xlsx,.xls" });
    body.append(
      h("p", { class: "muted", style: "margin-top:0" }, "Columns: Product Title, TPT URL, Grade Level (optional), Product Type (optional), Pages (optional, 6–40). First row can be headers."),
      f,
      h("div", { class: "row", style: "margin-top:10px" },
        h("button", { class: "btn primary", onclick: async () => {
          if (!f.files[0]) return toast("Choose a file first");
          try {
            const items = await loadSheetFile(f.files[0]);
            if (!items.length) return toast("No rows found");
            const r = await addItems(items);
            if (r.ok.length) location.hash = "#/products";
          } catch (e) {
            toast(e.message);
          }
        } }, "Import & start")),
    );
  }
  return h("div", { class: "card" },
    h("div", { class: "row", style: "margin-bottom:14px" },
      h("h2", { class: "grow" }, "What do you want to produce?"),
      h("div", { class: "tabs" }, ...tabs.map(([k, l]) => h("button", { class: state.inputTab === k ? "on" : "", onclick: () => { state.inputTab = k; render(); } }, l)))),
    body);
}

function queueCard() {
  const P = [...state.products].sort((a, b) => b.createdAt - a.createdAt);
  const controls = h("div", { class: "row" },
    h("h2", { class: "grow" }, "Production queue"),
    P.some((p) => p.exports?.zip?.ok)
      ? h("button", { class: "btn", onclick: async () => {
          for (const p of P.filter((x) => x.exports?.zip?.ok)) {
            await downloadStored(p, "zip");
            await sleep(900);
          }
        } }, "Download all ZIPs")
      : null,
    state.running
      ? h("button", { class: "btn", onclick: () => { state.paused = true; render(); } }, "Pause")
      : h("button", { class: "btn primary", disabled: !P.some((p) => ACTIVE.includes(p.status)), onclick: runQueue }, "Start / resume"),
  );
  if (!P.length) return h("div", { class: "card" }, controls, h("div", { class: "empty" }, "No products yet. ", h("a", { href: "#/new" }, "Start a production")));

  const rows = P.map((p) => {
    const total = p.plan?.pages?.length || 0;
    const done = Object.values(p.pageStatus).filter((v) => v === "done").length;
    const failed = Object.values(p.pageStatus).filter((v) => v === "error").length;
    const pct = progressOf(p);
    return h("tr", {},
      h("td", {}, h("a", { href: `#/p/${p.id}`, style: "font-weight:800" }, p.plan?.product?.title || p.title), h("div", { class: "muted" }, h("a", { href: p.link, target: "_blank", rel: "noopener" }, "reference ↗"))),
      h("td", {}, statusPill(p), h("div", { class: "muted", style: "margin-top:4px" }, p.stage)),
      h("td", {}, h("div", { class: "bar" }, h("i", { style: `width:${pct}%` })), h("div", { class: "muted" }, total ? `${done}/${total} pages` : "—")),
      h("td", {}, failed ? h("span", { class: "err" }, `${failed} failed`) : "0"),
      h("td", {}, p.exports ? (p.exports.ok ? (p.exports.stale ? "Needs re-export" : "PDF + ZIP ready") : "Export problem") : "—"),
      h("td", {}, h("div", { class: "row" },
        h("a", { class: "btn small", href: `#/p/${p.id}` }, "Open"),
        p.exports?.zip?.ok ? h("button", { class: "btn small accent", onclick: () => downloadStored(p, "zip") }, "ZIP") : null,
        p.exports?.pdfA4?.ok ? h("button", { class: "btn small", onclick: () => downloadStored(p, "pdfA4") }, "PDF") : null,
        p.status === "batch"
          ? [h("button", { class: "btn small", onclick: async (e) => { e.target.disabled = true; await checkBatch(p).catch((err) => toast(err.message)); e.target.disabled = false; } }, "Check now"),
            h("button", { class: "btn small", onclick: () => cancelBatchProduct(p) }, "Cancel")]
          : ACTIVE.includes(p.status)
          ? h("button", { class: "btn small", onclick: () => cancelProduct(p) }, "Cancel")
          : h("button", { class: "btn small", onclick: () => retryProduct(p) }, "Retry"),
        h("button", { class: "btn small", onclick: () => deleteProduct(p) }, "Delete"))),
    );
  });
  return h("div", { class: "card" }, controls,
    h("div", { style: "overflow-x:auto" }, h("table", {},
      h("thead", {}, h("tr", {}, ...["Product", "Stage", "Progress", "Failed pages", "Export", ""].map((t) => h("th", {}, t)))),
      h("tbody", {}, rows))));
}

// Files kept in memory after export, so a click saves at once (browsers may block a
// download that only starts after a slow database read).
const fileCache = new Map();

function fileName(p, kind) {
  const base = fileSafe(p.plan?.product?.title || p.title).replace(/ /g, "_");
  if (kind === "pptx") return `${base}_editable.pptx`;
  if (kind === "previewPdf") return `${base}_PREVIEW.pdf`;
  return kind === "zip" ? p.exports.zipName : `${base}_${kind === "pdfA4" ? "A4" : "US-Letter"}.pdf`;
}

async function downloadStored(p, kind) {
  try {
    const key = `${p.id}:${kind}`;
    const blob = fileCache.get(key) || (await store.getImage(key));
    if (!blob) return toast("File not found — click Re-export");
    fileCache.set(key, blob);
    download(blob, fileName(p, kind));
    return true;
  } catch (e) {
    toast(`Download failed: ${e.message}`);
    return false;
  }
}

// Saves the ZIP once, as soon as a book is ready.
async function autoDownload(p) {
  const stage = p.ready ? "ready" : "draft";
  if (settings.autoDownload === false || p.downloaded === stage || p.status !== "done" || !p.exports?.zip?.ok) return;
  if (await downloadStored(p, "zip")) {
    p.downloaded = stage;
    toast(`Downloaded: ${p.exports.zipName}`);
    await save(p);
  }
}

async function cancelProduct(p) {
  p.canceled = true;
  if (!state.running || p.status === "queued") setStage(p, "canceled", "Canceled");
  await save(p);
}
async function retryProduct(p) {
  p.canceled = false;
  p.error = "";
  for (const n of Object.keys(p.pageStatus)) if (p.pageStatus[n] === "error") p.pageStatus[n] = "pending";
  setStage(p, "queued", "Queued for retry");
  await save(p);
  runQueue();
}
async function deleteProduct(p) {
  if ((ACTIVE.includes(p.status) && state.running) || p.status === "batch") return toast("Cancel it first");
  if (!confirm(`Delete "${p.title}" and its generated pages from this browser?`)) return;
  for (const pg of p.plan?.pages || []) {
    await store.deleteImage(`${p.id}:${pg.n}`);
    await store.deleteImage(artKey(p, pg.n));
    imgCache.delete(`${p.id}:${pg.n}`);
  }
  for (const k of ["ref0", "ref1", "ref2", "ref3", "pdfA4", "pdfLetter", "zip", "pptx", "previewPdf", "scene", "thumb0", "thumb1", "thumb2", "thumb3"]) await store.deleteImage(`${p.id}:${k}`);
  await store.deleteProduct(p.id);
  state.products = state.products.filter((x) => x.id !== p.id);
  render();
}

// ---------- product view ----------
function field(label, value, actions = []) {
  return h("div", {}, h("div", { class: "field-h" }, h("b", {}, label), h("div", { class: "row" }, ...actions)), value);
}

async function regenText(p, kind, btn) {
  btn.disabled = true;
  try {
    const { value } = await api("text", { field: kind, plan: p.plan });
    if (kind === "seoTitle") {
      p.plan.seo.title = String(value);
      p.plan.seo.authorEdited = false;
    }
    if (kind === "description") {
      p.plan.description = String(value);
      p.plan.descriptionEdited = false;
    }
    if (kind === "tags" && value) {
      p.plan.product.subjects = value.subjects || p.plan.product.subjects;
      p.plan.product.tags = value.tags || p.plan.product.tags;
    }
    if (p.exports) p.exports.stale = true;
    await save(p);
    render();
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false;
  }
}

// A listing field the author rewrites; it stays marked "AI draft" until changed and saved.
function editableField(p, label, get, set, isMine, aiField, max) {
  const long = !max;
  const inp = h(long ? "textarea" : "input", { type: "text", style: long ? "min-height:180px" : "", "data-edit": aiField });
  inp.value = get();
  const count = h("span", { class: "muted" }, max ? `${inp.value.length}/${max}` : "");
  inp.oninput = () => { if (max) count.textContent = `${inp.value.length}/${max}`; };
  const badge = h("span", { class: `pill ${isMine() ? "done" : "partial"}` }, isMine() ? "Your words" : "AI draft");
  return field(label, h("div", {}, inp, count), [
    badge,
    h("button", { class: "btn small primary", onclick: async () => {
      const v = inp.value.trim();
      if (v === get()) return toast("Change the text first");
      set(v);
      if (p.exports) p.exports.stale = true;
      await save(p);
      toast("Saved");
      render();
    } }, "Save"),
    h("button", { class: "btn small", onclick: () => copy(inp.value) }, "Copy"),
    h("button", { class: "btn small", onclick: (e) => regenText(p, aiField, e.target) }, "AI draft")]);
}

function blueprintCard(p) {
  const pl = p.plan;
  const pr = pl.product || {};
  const review = p.status === "review";
  return h("div", { class: "card" },
    h("div", { class: "row" }, h("h3", { class: "grow" }, "Instructional blueprint"),
      review ? h("button", { class: "btn primary big", onclick: async () => {
        p.blueprintApproved = true;
        setStage(p, "queued", "Queued — building pages");
        await save(p);
        runQueue();
      } }, "Build pages") : h("span", { class: "muted" }, "Approved")),
    designRow(p),
    review ? h("div", { class: "warn" }, "Nothing is built yet. Check the objectives and the plan, edit any page with \"Edit content\" below (in your own words), then click Build pages. Only cover art and coloring pictures use image credits.") : null,
    h("div", { class: "two", style: "margin-top:10px" },
      h("div", {}, h("b", {}, "Learning objectives"), h("ul", { class: "clean" }, ...(pr.objectives || []).map((x) => h("li", {}, x)))),
      h("div", {}, h("b", {}, "Differentiation"), h("ul", { class: "clean" }, ...(pr.differentiation || []).map((x) => h("li", {}, x))))),
    h("div", { style: "overflow-x:auto;margin-top:12px" }, h("table", {},
      h("thead", {}, h("tr", {}, ...["#", "Page", "From the reference", "Purpose", "Your part"].map((t) => h("th", {}, t)))),
      h("tbody", {}, ...pl.pages.map((pg) => h("tr", {},
        h("td", {}, String(pg.n)),
        h("td", {}, h("b", {}, pg.title), h("div", { class: "muted" }, (pg.layout || "").replace("_", " "))),
        h("td", {}, pg.fromReference || "—"),
        h("td", {}, pg.purpose || "—"),
        h("td", {}, p.edited?.[pg.n] ? h("span", { class: "ok" }, "✓ edited · ") : null, pg.authorTodo || "Review and edit")))))));
}

// ---------- reference details from the author (notes + preview screenshots) ----------
function shrinkImage(file, max = 1024) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * s);
      c.height = Math.round(img.naturalHeight * s);
      const g = c.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`${file.name} is not a picture`));
    };
    img.src = url;
  });
}

async function saveRefImages(p, files) {
  const list = [...files].filter((f) => /^image\//.test(f.type)).slice(0, 4);
  for (let i = 0; i < 4; i++) await store.deleteImage(`${p.id}:ref${i}`);
  let n = 0;
  for (const f of list) {
    try {
      await store.putImage(`${p.id}:ref${n}`, await shrinkImage(f));
      n++;
    } catch (e) {
      toast(e.message);
    }
  }
  p.refImageCount = n;
}

async function refImages(p) {
  const out = [];
  for (let i = 0; i < (p.refImageCount || 0); i++) {
    const src = await store.getImage(`${p.id}:ref${i}`);
    if (src) out.push({ mime: "image/jpeg", b64: src.split(",")[1] });
  }
  return out;
}

// Notes + screenshots form, used for a new product, when the reference can't be read, and to re-analyze.
function refFields(p = null) {
  const notes = h("textarea", { "data-ref": "notes", style: "min-height:110px", placeholder: "Paste the reference's description and \"What's included\" list, or describe its pages: activity types, how many pages of each, grade, style..." });
  notes.value = p?.refNotes || "";
  const files = h("input", { type: "file", accept: "image/*", multiple: true, "data-ref": "files" });
  return { notes, files, el: h("div", {},
    h("label", { class: "f" }, "Reference details (from the TPT page)", notes),
    h("label", { class: "f", style: "margin-top:10px" }, "Preview screenshots (up to 4 pictures of the reference's pages)", files)) };
}

function conceptCard(p) {
  const a = p.plan?.analysis || p.analysis;
  const needs = p.status === "needsref";
  const canRedo = p.status === "review" || needs;
  const ref = refFields(p);
  const redo = canRedo ? h("details", { open: needs || undefined, style: "margin-top:12px" },
    h("summary", {}, needs ? "Add the reference details" : "Add reference details and analyze again"),
    h("div", { style: "margin-top:10px" }, ref.el,
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn primary", "data-ref": "analyze", onclick: async () => {
          p.refNotes = ref.notes.value.trim().slice(0, 6000);
          if (ref.files.files.length) await saveRefImages(p, ref.files.files);
          if (p.refNotes.length < 40 && !p.refImageCount && !p.scrape?.ok) return toast("Add the description or at least one screenshot first");
          Object.assign(p, { analysis: null, plan: null, titleOnly: false, pageStatus: {}, approved: {}, edited: {}, blueprintApproved: false });
          setStage(p, "queued", "Queued — studying the reference");
          await save(p);
          runQueue();
        } }, "Analyze the reference"),
        needs ? h("button", { class: "btn", onclick: async () => {
          if (!confirm("Plan from the title only? The concept will be a guess, not the reference's.")) return;
          p.titleOnly = true;
          setStage(p, "queued", "Queued — title only");
          await save(p);
          runQueue();
        } }, "Plan from the title only (not recommended)") : null,
        p.link ? h("a", { class: "btn", href: p.link, target: "_blank", rel: "noopener" }, "Open the reference ↗") : null))) : null;
  if (!a) {
    return h("div", { class: "card" },
      h("h3", {}, "Reference concept"),
      h("div", { class: "warn" }, needs
        ? `Morbook could not read the reference page${p.scrape?.reason ? ` (${p.scrape.reason})` : ""}. It does not guess the concept from the title: paste the product's description and "What's included", or add screenshots of its preview pages.`
        : "Not analyzed yet."),
      redo);
  }
  const src = a.sources || {};
  const seen = [src.pageText ? "TPT page text" : null, src.pictures ? `${src.pictures} preview picture(s)` : null, src.notes ? "your notes" : null].filter(Boolean);
  const gaps = p.plan?.gaps || [];
  return h("div", { class: "card" },
    h("div", { class: "row" }, h("h3", { class: "grow" }, "Reference concept — the foundation of this product"),
      h("span", { class: `pill ${a.confidence === "high" ? "done" : a.confidence === "medium" ? "queued" : "partial"}` }, `Confidence: ${a.confidence}`)),
    h("div", { class: "muted", style: "margin-top:6px" }, `Read from: ${seen.join(" · ") || "the title only"}`),
    src.titleOnly || a.confidence === "low" ? h("div", { class: "warn" }, "The concept below is mostly a guess. Add the reference's description or screenshots and analyze again.") : null,
    h("div", { class: "two", style: "margin-top:12px" },
      h("div", {},
        h("b", {}, a.resourceType || "Resource"), h("p", { style: "margin:4px 0 10px" }, a.concept),
        h("div", { class: "muted" }, [a.theme, a.gradeLevel, a.ageRange && `ages ${a.ageRange}`, a.pageCount && `${a.pageCount} pages`].filter(Boolean).join(" · ")),
        a.organization ? h("p", {}, h("b", {}, "Organization: "), a.organization) : null,
        a.progression ? h("p", {}, h("b", {}, "Progression: "), a.progression) : null,
        a.visualStyle ? h("p", {}, h("b", {}, "Look: "), a.visualStyle) : null),
      h("div", {},
        h("b", {}, "Activity types"),
        h("table", {}, h("thead", {}, h("tr", {}, ...["Activity", "Children…", "Share", "Seen in"].map((t) => h("th", {}, t)))),
          h("tbody", {}, ...(a.activityTypes || []).map((x) => h("tr", {}, h("td", {}, h("b", {}, x.name)), h("td", {}, x.howChildrenInteract), h("td", {}, x.share), h("td", {}, x.seenIn))))))),
    a.unknowns?.length ? h("div", { class: "warn" }, h("b", {}, "Could not be checked: "), a.unknowns.join(" · ")) : null,
    gaps.length ? h("div", { class: "warn" }, h("b", {}, "Activities Morbook cannot draw yet (add them yourself): "), gaps.map((g0) => `${g0.activity} → ${g0.handledAs}`).join(" · ")) : null,
    redo);
}

// Design picker: style (frame, banner, title font) and colors. Pages are redrawn for free.
function designRow(p) {
  const pl = p.plan;
  const current = styleOf(pl);
  const sel = h("select", { "data-design": "style", style: "width:auto", onchange: (e) => applyDesign(p, { style: e.target.value }) },
    ...Object.entries(STYLES).map(([k, v]) => h("option", { value: k }, v.name)));
  sel.value = current;
  const now = (pl.product?.palette || []).map((c) => c.hex).join();
  const swatch = ([name, cols]) => h("button", { class: "btn small", title: name, "data-palette": name, style: `display:inline-flex;gap:0;padding:5px;${cols.join() === now ? "outline:3px solid var(--brand)" : ""}`, onclick: () => applyDesign(p, { palette: cols }) },
    ...cols.map((c) => h("span", { style: `width:18px;height:22px;background:${c};display:inline-block` })));
  return h("div", { class: "row", style: "margin-top:12px;flex-wrap:wrap;gap:8px" },
    h("b", {}, "Design"), sel, ...Object.entries(PALETTES).map(swatch),
    h("button", { class: "btn small", "data-design": "shuffle", onclick: () => {
      const styles = Object.keys(STYLES).filter((k) => k !== current);
      const pals = Object.values(PALETTES).filter((c) => c.join() !== now);
      applyDesign(p, { style: styles[Math.floor(Math.random() * styles.length)], palette: pals[Math.floor(Math.random() * pals.length)] });
    } }, "Shuffle design"));
}

let designBusy = false;
async function applyDesign(p, { style, palette }) {
  if (designBusy) return toast("Still redrawing, one moment");
  designBusy = true;
  try {
    if (style) p.plan.style = style;
    if (palette) p.plan.product.palette = palette.map((hex) => ({ name: hex, hex }));
    await save(p);
    render();
    const built = p.plan.pages.filter((pg) => pg.layout && p.pageStatus[pg.n] === "done");
    if (built.length) {
      toast(`Redrawing ${built.length} pages with the new design (free)`);
      for (const pg of built) await makeCodePage(p, pg);
      if (p.exports) p.exports.stale = true;
      await save(p);
      render();
      toast("New design applied. Click Re-export to update the files.");
    }
  } catch (e) {
    toast(e.message);
  } finally {
    designBusy = false;
  }
}

const QC_ITEMS = [
  "Educational accuracy checked",
  "Age-appropriate for the grade",
  "Original (nothing copied from the reference)",
  "Instructions are clear",
  "Grammar and spelling checked",
  "Pages are consistent",
  "No copyright or trademark problems",
  "Printing quality checked (test print)",
  "Accessible and easy to understand",
  "My own instructional design and edits (TPT AI policy)",
];

function checklistCard(p) {
  const pl = p.plan;
  const pages = pl.pages;
  p.qc = p.qc || {};
  const items = [...QC_ITEMS, ...(pl.product?.qualityChecks || [])];
  const auto = [
    [`All ${pages.length} pages approved by you`, pages.every((pg) => p.approved[pg.n])],
    ["Listing title rewritten in your words", !!pl.seo?.authorEdited],
    ["Description rewritten in your words", !!pl.descriptionEdited],
    [`Pages you edited: ${Object.keys(p.edited || {}).length} of ${pages.length}`, Object.keys(p.edited || {}).length > 0],
  ];
  const allDone = items.every((it) => p.qc[it]) && auto.every(([, ok]) => ok);
  return h("div", { class: "card" },
    h("div", { class: "row" }, h("h3", { class: "grow" }, "Before publishing"),
      p.ready
        ? h("button", { class: "btn", onclick: async () => { p.ready = false; await save(p); render(); } }, "Back to draft")
        : h("button", { class: "btn primary", disabled: !allDone, onclick: async (e) => {
            p.ready = true;
            await save(p);
            await reExport(p, e.target);
            await autoDownload(p);
          } }, "Mark ready to publish")),
    h("p", { class: "muted" }, "Morbook builds drafts. You make the educational decisions, edit the content, check it and approve it."),
    h("div", { class: "two" },
      h("div", {}, ...auto.map(([label, ok]) => h("div", { class: ok ? "ok" : "err", style: "margin:6px 0;font-weight:800" }, `${ok ? "✓" : "✗"} ${label}`))),
      h("div", {}, ...items.map((it) => h("label", { class: "row", style: "gap:8px;margin:6px 0" },
        h("input", { type: "checkbox", ...(p.qc[it] ? { checked: true } : {}), onchange: async (e) => { p.qc[it] = e.target.checked; await save(p); render(); } }), it)))));
}

function productView(p) {
  const pl = p.plan;
  const head = h("div", { class: "card" },
    h("div", { class: "row" },
      h("a", { class: "btn small", href: "#/products" }, "← My Products"),
      h("h2", { class: "grow", style: "font-size:24px" }, pl?.product?.title || p.title),
      statusPill(p)),
    h("div", { class: "muted", style: "margin-top:6px" }, p.stage, " · reference: ", h("a", { href: p.link, target: "_blank", rel: "noopener" }, p.title)),
    p.scrape && !p.scrape.ok ? h("div", { class: "warn" }, `The reference page could not be read (${p.scrape.reason}). The plan used the title only.`) : null,
    p.error ? h("div", { class: "warn" }, p.error) : null,
    pl && p.status !== "review" ? h("div", { class: "row", style: "margin-top:12px" },
      h("button", { class: "btn primary", onclick: (e) => reExport(p, e.target) }, p.exports ? (p.exports.stale ? "Re-export (changes)" : "Re-export") : "Export now"),
      p.exports?.pdfA4?.ok ? h("button", { class: "btn", onclick: () => downloadStored(p, "pdfA4") }, "PDF A4") : null,
      p.exports?.pdfLetter?.ok ? h("button", { class: "btn", onclick: () => downloadStored(p, "pdfLetter") }, "PDF US Letter") : null,
      p.exports?.previewPdf ? h("button", { class: "btn", title: "Cover + one page of each activity, for TPT's preview file", onclick: () => downloadStored(p, "previewPdf") }, "Preview PDF") : null,
      p.exports?.pptx ? h("button", { class: "btn", title: "Open in PowerPoint, Google Slides or Keynote and edit every text", onclick: () => downloadStored(p, "pptx") }, "PowerPoint (editable)") : null,
      p.exports?.zip?.ok ? h("button", { class: "btn accent", onclick: () => downloadStored(p, "zip") }, "Download ZIP") : null,
      failedPages(p).length && !state.running ? h("button", { class: "btn", onclick: () => retryProduct(p) }, `Generate missing pages (${failedPages(p).length})`) : null,
      h("span", { class: "muted" }, `Est. cost $${estimateCost(p, RATES).toFixed(2)}${p.textUsed ? ` · text: ${NAMES[p.textUsed.provider]} ${p.textUsed.model}` : ""}${p.imageUsed ? ` · images: ${NAMES[p.imageUsed.provider]} ${p.imageUsed.model}` : ""}`)) : null);

  if (!pl) {
    if (p.status === "needsref" || p.analysis) return h("div", {}, head, conceptCard(p), p.status === "needsref" ? null : h("div", { class: "card" }, h("div", { class: "spin" }), h("p", { class: "muted" }, "Planning the new product on the reference's concept…")));
    return h("div", {}, head, h("div", { class: "card" }, h("div", { class: "spin" }), h("p", { class: "muted" }, "Studying the reference…")));
  }

  const pr = pl.product || {};
  const ref = pl.reference || {};
  const listing = h("div", { class: "card" },
    h("h3", {}, "TPT listing"),
    h("div", { class: "warn", style: "margin:8px 0" }, "TPT's AI policy: don't paste AI titles or descriptions. Rewrite them in your own words here; Morbook marks them as yours once you change and save them."),
    editableField(p, "SEO title", () => pl.seo?.title || "", (v) => { pl.seo.title = v; pl.seo.authorEdited = true; }, () => pl.seo?.authorEdited, "seoTitle", 75),
    editableField(p, "Description", () => pl.description || "", (v) => { pl.description = v; pl.descriptionEdited = true; }, () => pl.descriptionEdited, "description"),
    field("Subjects (3) & tags (6) — verify in TPT", h("div", { class: "chips" }, ...(pr.subjects || []).map((s) => h("span", { class: "chip" }, s)), ...(pr.tags || []).map((s) => h("span", { class: "chip", style: "background:var(--accent-light);color:#b24a1c" }, s))), [
      h("button", { class: "btn small", onclick: () => copy([...(pr.subjects || []), ...(pr.tags || [])].join(", ")) }, "Copy"),
      h("button", { class: "btn small", onclick: (e) => regenText(p, "tags", e.target) }, "Regenerate")]),
    h("div", { class: "muted", style: "margin-top:10px" }, `Grades: ${pr.gradeLevel || "—"} · Pages: ${pl.pages.length} · Student pages: ${pr.studentPages ?? "—"} · Prep: ${pr.teacherPrep || "—"}`),
  );

  const analysis = h("div", { class: "card" },
    h("h3", {}, "Reference analysis"),
    h("div", { class: "muted", style: "margin-top:6px" }, Object.entries(ref.verified || {}).map(([k, v]) => `${k}: ${v}`).join(" · ")),
    h("b", { style: "display:block;margin-top:10px" }, "Why it sells"), h("ul", { class: "clean" }, ...(ref.whySells || []).map((x) => h("li", {}, x))),
    h("b", { style: "display:block;margin-top:10px" }, "Complaints / weaknesses"), h("ul", { class: "clean" }, ...(ref.complaints || []).map((x) => h("li", {}, x))),
    h("b", { style: "display:block;margin-top:10px" }, "Our improvements"), h("ul", { class: "clean" }, ...(pr.improvements || []).map((x) => h("li", {}, x))),
    h("details", {}, h("summary", {}, "Design blueprint"), h("div", { class: "box", style: "margin-top:8px" }, pl.design || "")),
    h("details", {}, h("summary", {}, "Preview plan"), h("div", { class: "box", style: "margin-top:8px" }, pl.previewPlan || "")),
  );

  const grid = h("div", { class: "grid" });
  for (const pg of pl.pages) grid.append(pageCard(p, pg));
  const blueprint = isCodePlan(p) ? blueprintCard(p) : null;
  const checklist = isCodePlan(p) && p.status !== "review" ? checklistCard(p) : null;

  const qa = p.qa ? h("div", { class: "card" },
    h("h3", {}, "Quality check"),
    h("ul", { class: "clean" },
      h("li", {}, `Page count: ${p.qa.pageCountOk ? "OK" : "wrong"}`),
      h("li", {}, `Order: ${p.qa.orderOk ? "OK" : "wrong"}`),
      h("li", {}, `Duplicates: ${p.qa.duplicates.length ? p.qa.duplicates.map((d) => d.join(" & ")).join(", ") : "none found"}`),
      ...Object.entries(p.qa.pages).filter(([, v]) => v.length).map(([n, v]) => h("li", { class: "err" }, `Page ${n}: ${v.join("; ")}`)),
      p.exports ? h("li", {}, `PDF A4: ${p.exports.pdfA4.ok ? "valid" : p.exports.pdfA4.problem} · PDF Letter: ${p.exports.pdfLetter.ok ? "valid" : p.exports.pdfLetter.problem} · ZIP: ${p.exports.zip.ok ? `opens (${p.exports.zip.files} files)` : p.exports.zip.problem || `missing ${p.exports.zip.missing.length}`}`) : null),
    h("p", { class: "muted" }, "Spelling inside images, answer correctness and originality are not checked automatically — review each page and click Approve.")) : null;

  const thumbs = h("div", { class: "thumbs" });
  if (p.exports?.thumbs) {
    (async () => {
      for (let i = 0; i < p.exports.thumbs; i++) {
        const src = await store.getImage(`${p.id}:thumb${i}`);
        if (src) thumbs.append(h("figure", {}, h("img", { src, alt: `Preview ${i + 1}` }), h("figcaption", {}, `Preview ${i + 1}`, h("button", { class: "btn small", onclick: () => { const a = h("a", { href: src, download: `preview-${i + 1}.png` }); a.click(); } }, "Download"))));
      }
    })();
  }

  return h("div", {}, head,
    isCodePlan(p) ? conceptCard(p) : null,
    blueprint,
    checklist,
    h("div", { class: "two" }, listing, analysis),
    h("div", { class: "card" }, h("div", { class: "row", style: "margin-bottom:12px" }, h("h3", { class: "grow" }, `Pages (${pl.pages.length})`),
      h("button", { class: "btn small", onclick: async () => { pl.pages.forEach((pg) => { if (p.pageStatus[pg.n] === "done") p.approved[pg.n] = true; }); await save(p); render(); } }, "Approve all generated")), grid),
    qa,
    p.exports?.thumbs ? h("div", { class: "card" }, h("h3", { style: "margin-bottom:12px" }, "Preview images (2000×2000, built from real pages)"), thumbs) : null);
}

function pageCard(p, pg) {
  const st = p.pageStatus[pg.n] || "pending";
  const imgBox = h("div", { class: "img" });
  if (st === "working") imgBox.append(h("div", { class: "spin" }));
  else if (st === "done") {
    getPageImage(`${p.id}:${pg.n}`).then((src) => {
      if (src) {
        const im = h("img", { src, alt: pg.title, loading: "lazy" });
        imgBox.append(im);
        imgBox.onclick = () => openModal(h("img", { src, alt: pg.title }));
      }
    });
  } else imgBox.append(h("span", { class: st === "error" ? "err" : "muted", style: "padding:10px;text-align:center" }, st === "error" ? p.pageErrors[pg.n] || "Failed" : "Not generated yet"));

  const problems = p.qa?.pages?.[pg.n] || [];
  const appr = h("input", { type: "checkbox", ...(p.approved[pg.n] ? { checked: true } : {}), disabled: st !== "done", onchange: async (e) => { p.approved[pg.n] = e.target.checked; await save(p); } });
  const code = !!pg.layout;
  const puzzle = ["word_search", "maze", "matching", "sort"].includes(pg.layout);
  const regen = async () => {
    await generatePage(p, pg, { newArt: NEEDS_ART.has(pg.layout), newPuzzle: puzzle });
    if (puzzle) await redrawKeys(p);
    await save(p);
    render();
  };
  return h("div", { class: "pg" }, imgBox,
    h("div", { class: "meta" },
      h("div", { class: "k" }, `${pg.n} · ${(pg.layout || pg.kind).replace("_", " ")}`, p.edited?.[pg.n] ? h("span", { class: "pill done", style: "margin-left:6px" }, "edited") : null),
      h("div", { class: "t" }, pg.title),
      problems.length ? h("div", { class: "err" }, problems.join("; ")) : null,
      h("label", { class: "row muted", style: "gap:6px" }, appr, "Approved"),
      h("div", { class: "row" },
        code ? h("button", { class: "btn small primary", onclick: () => editContent(p, pg) }, "Edit content") : null,
        h("button", { class: "btn small", disabled: st === "working", onclick: regen }, !code ? "Regenerate" : NEEDS_ART.has(pg.layout) ? "New picture" : puzzle ? "New puzzle" : "Redraw"),
        !code || NEEDS_ART.has(pg.layout) ? h("button", { class: "btn small", onclick: () => editPrompt(p, pg) }, code ? "Picture prompt" : "Edit prompt") : null)));
}

// ---------- content editor (code-made pages) ----------
const PATH_KINDS = ["straight", "wave", "zigzag", "bumps", "loops", "steps"];
const COUNT_SHAPES = ["star", "heart", "circle", "square", "triangle", "flower", "diamond"];
const lines = (v) => String(v || "").split("\n").map((x) => x.trim()).filter(Boolean);

function contentFields(pg) {
  const f = [];
  const add = (key, label, kind, get, set, hint = "") => f.push({ key, label, kind, get, set, hint });
  add("title", "Title", "input", () => pg.title, (v) => (pg.title = v));
  if (pg.layout === "cover") {
    add("subtitle", "Subtitle", "input", () => pg.subtitle || "", (v) => (pg.subtitle = v));
    add("band", "Bottom band (subject | grades)", "input", () => pg.band || "", (v) => (pg.band = v));
    add("art", "Picture description (changing it makes a new picture)", "textarea", () => pg.art || "", (v) => (pg.art = v));
    return f;
  }
  if (pg.layout !== "answer_key") add("instructions", "Instructions", "input", () => pg.instructions || "", (v) => (pg.instructions = v));
  const ITEM_LABELS = { directions: "Steps (one per line)", writing: "Sentence starters / checklist (one per line)", cards: "Cards (one per line)", trace: "Words or sentences to trace (one per line)", draw_write: "Sentence starters (one per line)" };
  if (ITEM_LABELS[pg.layout])
    add("items", ITEM_LABELS[pg.layout], "textarea", () => (pg.items || []).join("\n"), (v) => (pg.items = lines(v)));
  if (pg.layout === "directions") {
    add("materials", "Materials (one per line)", "textarea", () => (pg.materials || []).join("\n"), (v) => (pg.materials = lines(v)));
    add("tips", "Tips (one per line)", "textarea", () => (pg.tips || []).join("\n"), (v) => (pg.tips = lines(v)));
  }
  if (pg.layout === "word_search") {
    add("words", "Words (one per line, letters only)", "textarea", () => (pg.words || []).join("\n"), (v) => (pg.words = [...new Set(lines(v).map((w) => w.toUpperCase().replace(/[^A-Z]/g, "")).filter((w) => w.length >= 2))]));
  }
  if (["word_search", "maze"].includes(pg.layout)) add("gridSize", "Grid size", "number", () => pg.gridSize || 12, (v) => (pg.gridSize = Math.min(Math.max(Number(v) || 12, 6), pg.layout === "maze" ? 24 : 16)));
  if (pg.layout === "matching")
    add("pairs", "Pairs (one per line: left = right)", "textarea", () => (pg.pairs || []).map((x) => x.join(" = ")).join("\n"), (v) => (pg.pairs = lines(v).map((l) => l.split("=").map((x) => x.trim())).filter((x) => x[0] && x[1]).slice(0, 8)));
  if (pg.layout === "sort") {
    add("categories", "Groups (one per line, 2-3)", "textarea", () => (pg.categories || []).join("\n"), (v) => (pg.categories = lines(v).slice(0, 3)));
    add("sortItems", "Cards to sort (one per line: word = group)", "textarea", () => (pg.sortItems || []).map((x) => `${x.text} = ${x.cat}`).join("\n"),
      (v) => (pg.sortItems = lines(v).map((l) => { const [t, c = ""] = l.split("="); return { text: t.trim(), cat: c.trim() }; }).filter((x) => x.text).slice(0, 12)));
  }
  if (pg.layout === "fill_blank") add("words", "Word bank (one per line; empty = use the answers)", "textarea", () => (pg.words || []).join("\n"), (v) => (pg.words = lines(v)));
  if (pg.layout === "questions" || pg.layout === "fill_blank")
    add("questions", pg.layout === "fill_blank" ? "Sentences (one per line: sentence with ___ = answer)" : "Questions (one per line: question = answer | choice; choice; choice)", "textarea",
      () => (pg.questions || []).map((q) => `${q.q} = ${q.a}${q.choices?.length ? ` | ${q.choices.join("; ")}` : ""}`).join("\n"),
      (v) => (pg.questions = lines(v).map((l) => {
        const [qa, ch = ""] = l.split("|");
        const [q, a = ""] = qa.split("=");
        return { q: q.trim(), a: a.trim(), choices: ch.split(";").map((x) => x.trim()).filter(Boolean) };
      }).filter((q) => q.q).slice(0, 8)));
  if (pg.layout === "writing" || pg.layout === "draw_write") add("primaryLines", "Primary lines (K-2): yes / no", "input", () => (pg.primaryLines ? "yes" : "no"), (v) => (pg.primaryLines = /^y/i.test(v)));
  if (pg.layout === "trace_lines" || pg.layout === "cut_lines")
    add("paths", `Paths (one per line: ${PATH_KINDS.join(", ")})`, "textarea", () => (pg.paths || []).join("\n"), (v) => {
      const ok = lines(v).map((x) => x.toLowerCase()).filter((x) => PATH_KINDS.includes(x)).slice(0, 6);
      if (ok.length) pg.paths = ok;
    });
  if (pg.layout === "dot_to_dot") {
    add("shape", `Shape (${DOT_SHAPES.join(", ")})`, "input", () => pg.shape || "star", (v) => { if (DOT_SHAPES.includes(v.toLowerCase())) pg.shape = v.toLowerCase(); });
    add("dots", "Number of dots (8-40)", "number", () => pg.dots || 20, (v) => (pg.dots = Math.min(Math.max(Math.round(Number(v) || 20), 8), 40)));
  }
  if (pg.layout === "count_objects")
    add("rows", `Rows (one per line: shape = count; shapes: ${COUNT_SHAPES.join(", ")})`, "textarea", () => (pg.rows || []).map((r) => `${r.shape} = ${r.count}`).join("\n"),
      (v) => {
        const rows = lines(v).map((l) => {
          const [sh, c = "1"] = l.split("=").map((x) => x.trim().toLowerCase());
          return { shape: COUNT_SHAPES.includes(sh) ? sh : "star", count: Math.min(Math.max(Math.round(Number(c) || 1), 1), 20) };
        }).slice(0, 6);
        if (rows.length) pg.rows = rows;
      });
  if (pg.layout === "coloring") add("art", "Picture description (changing it makes a new picture)", "textarea", () => pg.art || "", (v) => (pg.art = v));
  return f;
}

function editContent(p, pg) {
  const fields = contentFields(pg);
  const inputs = fields.map((fd) => {
    const el = h(fd.kind === "textarea" ? "textarea" : "input", { type: fd.kind === "number" ? "number" : "text", style: fd.kind === "textarea" ? "min-height:120px" : "", "data-content": fd.key });
    el.value = fd.get();
    return el;
  });
  const instr = h("input", { type: "text", placeholder: "Optional: ask the AI for a new draft (e.g. easier words, 8 questions about plants)" });
  const saveIt = async () => {
    const before = JSON.stringify(pg);
    const oldArt = pg.art;
    fields.forEach((fd, i) => fd.set(inputs[i].value.trim()));
    if (JSON.stringify(pg) === before) return closeModal();
    p.edited = { ...(p.edited || {}), [pg.n]: true };
    if (pg.layout === "cover" || pg.layout === "coloring") pg.prompt = artPromptFor(p, pg);
    closeModal();
    if (p.status !== "review") {
      await generatePage(p, pg, { newArt: NEEDS_ART.has(pg.layout) && pg.art !== oldArt });
      if (GRADABLE.includes(pg.layout)) await redrawKeys(p);
    } else if (NEEDS_ART.has(pg.layout) && pg.art !== oldArt) await store.deleteImage(artKey(p, pg.n));
    if (p.exports) p.exports.stale = true;
    await save(p);
    render();
  };
  openModal(h("div", {},
    h("h3", {}, `Page ${pg.n} — edit content`),
    h("p", { class: "muted" }, "Write it in your own words. The page is redrawn for free; only a new picture costs credits."),
    ...fields.map((fd, i) => h("label", { class: "f", style: "margin-top:10px" }, fd.label, inputs[i])),
    h("div", { class: "row", style: "margin-top:12px" }, h("div", { class: "grow" }, instr),
      h("button", { class: "btn", onclick: async (e) => {
        if (!instr.value.trim()) return toast("Write what to change first");
        e.target.disabled = true;
        try {
          const draft = { ...pg };
          contentFields(draft).forEach((fd, i) => fd.set(inputs[i].value.trim()));
          const { value } = await api("text", { field: "pageContent", plan: p.plan, page: draft, instruction: instr.value.trim() });
          contentFields(value).forEach((fd, i) => (inputs[i].value = fd.get()));
        } catch (err) {
          toast(err.message);
        } finally {
          e.target.disabled = false;
        }
      } }, "AI draft")),
    h("div", { class: "row", style: "margin-top:14px" },
      h("div", { class: "grow" }),
      h("button", { class: "btn", onclick: closeModal }, "Close"),
      h("button", { class: "btn primary", onclick: saveIt }, "Save & redraw"))));
}

// Same rule as the server's planner: illustration only, never text in the picture.
const ART_PREFIX = {
  cover: "Illustration only for a children's educational book cover. Absolutely NO text, NO letters, NO words, NO numbers, NO logos, NO watermark anywhere in the image. Friendly flat cartoon style with clean outlines, bright cheerful colors, plain white background around the scene, centered composition with safe margins.",
  coloring: "Coloring page line art only. Pure black outlines on a pure white background, clean closed shapes, medium-thick lines, no shading, no gray, no hatching, no fill. Absolutely NO text, NO letters, NO words, NO numbers, NO border, NO watermark. Centered subject with white space around it.",
};
function artPromptFor(p, pg) {
  return pg.layout === "cover" ? `${ART_PREFIX.cover} Scene: ${pg.art || pg.title}. ${p.plan.artStyle || ""}`.trim() : `${ART_PREFIX.coloring} Subject: ${pg.art || pg.title}.`;
}

function openModal(content) {
  const m = $("modal");
  $("modalIn").replaceChildren(content);
  m.classList.add("open");
  m.onclick = (e) => { if (e.target === m) m.classList.remove("open"); };
}
const closeModal = () => $("modal").classList.remove("open");

function editPrompt(p, pg) {
  const ta = h("textarea", { style: "min-height:260px" });
  ta.value = pg.prompt;
  const instr = h("input", { type: "text", placeholder: "Optional: tell the AI what to change (e.g. thicker lines, 8 items instead of 6)" });
  const saveIt = async (regen) => {
    pg.prompt = ta.value.trim();
    await save(p);
    closeModal();
    if (regen) await generatePage(p, pg, { newArt: true });
    render();
  };
  openModal(h("div", {},
    h("h3", {}, `Page ${pg.n} — ${pg.title}`),
    h("p", { class: "muted" }, pg.answer ? `Answer: ${pg.answer}` : ""),
    ta,
    h("div", { class: "row", style: "margin-top:10px" }, h("div", { class: "grow" }, instr),
      h("button", { class: "btn", onclick: async (e) => {
        if (!instr.value.trim()) return toast("Write what to change first");
        e.target.disabled = true;
        try {
          const { value } = await api("text", { field: "pagePrompt", plan: p.plan, page: { ...pg, prompt: ta.value }, instruction: instr.value.trim() });
          ta.value = value;
        } catch (err) {
          toast(err.message);
        } finally {
          e.target.disabled = false;
        }
      } }, "AI rewrite")),
    h("div", { class: "row", style: "margin-top:12px" },
      h("button", { class: "btn", onclick: () => copy(ta.value) }, "Copy"),
      h("div", { class: "grow" }),
      h("button", { class: "btn", onclick: closeModal }, "Close"),
      h("button", { class: "btn", onclick: () => saveIt(false) }, "Save"),
      h("button", { class: "btn primary", onclick: () => saveIt(true) }, "Save & regenerate"))));
}

async function reExport(p, btn) {
  btn.disabled = true;
  const old = p.stage;
  try {
    setStage(p, p.status, "Quality check");
    await runQA(p, false);
    setStage(p, p.status, "Building PDF & ZIP");
    await exportProduct(p);
    const done = !failedPages(p).length && p.qa.ok && p.exports.ok;
    setStage(p, done ? "done" : "partial", done ? (p.ready ? "Ready to publish — final ZIP exported" : "Draft built — review, edit, then finish the checklist") : "Exported with problems — see QA");
    toast("Export ready");
  } catch (e) {
    toast(e.message);
    setStage(p, p.status, old);
  } finally {
    btn.disabled = false;
    await save(p);
  }
}

// ---------- AI settings page ----------
const MODEL_PRESETS = {
  text: { openai: ["gpt-4.1", "gpt-4.1-mini", "gpt-4o"], gemini: ["gemini-3.5-flash", "gemini-3.5-pro"] },
  image: { fal: ["fal-ai/flux/schnell", "fal-ai/flux/dev"], openai: ["gpt-image-1-mini", "gpt-image-1.5", "gpt-image-1"] },
};

function keyField(label, name, hint) {
  const inp = h("input", { type: "password", value: aiKeys[name] || "", placeholder: hint, autocomplete: "off", "data-key": name });
  const eye = h("button", { class: "eye", type: "button", title: "Show / hide", onclick: () => { inp.type = inp.type === "password" ? "text" : "password"; } }, "👁");
  return { inp, el: h("label", { class: "f" }, label, h("div", { class: "keyrow" }, inp, eye)) };
}

function providerBlock(kind, title, options, keyInputs) {
  const cfg = settings.ai[kind];
  const sel = h("select", { "data-provider": kind }, h("option", { value: "auto" }, "Auto — use whichever key is connected"), ...options.map(([v, l]) => h("option", { value: v }, l)));
  sel.value = cfg.provider;
  const list = h("datalist", { id: `models-${kind}` });
  const model = h("input", { type: "text", value: cfg.model || "", placeholder: "Default model", list: `models-${kind}`, "data-model": kind });
  const fillModels = () => {
    const p = sel.value === "auto" ? (kind === "text" ? ["openai", "gemini"] : ["openai", "fal"]).find((x) => keyInputs[x]?.inp.value.trim()) || "openai" : sel.value;
    list.replaceChildren(...(MODEL_PRESETS[kind][p] || []).map((m) => h("option", { value: m })));
    model.placeholder = kind === "image" && p === "openai" ? "Default: gpt-image-1-mini (cheapest)" : `Default: ${(MODEL_PRESETS[kind][p] || [""])[0]}`;
  };
  sel.onchange = fillModels;
  fillModels();
  const result = h("span", { class: "muted" });
  const test = h("button", { class: "btn", type: "button", onclick: async () => {
    test.disabled = true;
    result.className = "muted";
    result.textContent = "Testing…";
    try {
      const prev = { keys: aiKeys, ai: settings.ai };
      aiKeys = readKeys(keyInputs);
      settings.ai = { ...settings.ai, [kind]: { provider: sel.value, model: model.value.trim() } };
      const r = await api("test", { kind });
      aiKeys = prev.keys;
      settings.ai = prev.ai;
      result.className = "ok";
      result.textContent = `✓ Connected: ${NAMES[r.provider]} · ${r.model}${r.note ? ` — ${r.note}` : ""}`;
    } catch (e) {
      result.className = "err";
      result.textContent = e.message;
    } finally {
      test.disabled = false;
    }
  } }, "Test connection");
  return { sel, model, el: h("div", { class: "card" },
    h("h2", {}, title),
    h("div", { class: "two", style: "margin-top:14px" }, h("label", { class: "f" }, "Provider", sel), h("label", { class: "f" }, "Model", model, list)),
    h("div", { class: "row", style: "margin-top:12px" }, test, result)) };
}

function readKeys(keyInputs) {
  const k = {};
  for (const [name, f] of Object.entries(keyInputs)) k[name] = f.inp.value.trim();
  return k;
}

function settingsView() {
  const keyInputs = {
    openai: keyField("OpenAI API key", "openai", "sk-..."),
    gemini: keyField("Google Gemini API key", "gemini", "AIza..."),
    fal: keyField("fal.ai API key", "fal", "key id:secret"),
  };
  const remember = h("input", { type: "checkbox", ...(settings.ai.remember ? { checked: true } : {}) });
  const text = providerBlock("text", "Plan, SEO & text", [["openai", "OpenAI"], ["gemini", "Google Gemini"]], keyInputs);
  const image = providerBlock("image", "Covers & pages (images)", [["fal", "fal.ai (FLUX)"], ["openai", "OpenAI Images"]], keyInputs);

  const pw = h("input", { type: "password", value: settings.password || "", placeholder: "Only if APP_PASSWORD is set in Vercel" });
  const pc = h("input", { type: "number", min: "6", max: "40", value: settings.pageCount, "data-setting": "pageCount" });
  const q = h("select", {}, ...["low", "medium", "high"].map((v) => h("option", { value: v }, v)));
  q.value = settings.quality;
  const cc = h("input", { type: "number", min: "1", max: "4", value: settings.concurrency });
  const fo = h("input", { type: "text", value: settings.focus || "", placeholder: "Optional extra notes for every product, e.g. cute style, kid characters" });
  const dty = typeSelect(settings.productType);
  const ps = h("select", {}, h("option", { value: "color" }, "Full color"), h("option", { value: "bw" }, "Black & white (low ink)"));
  ps.value = settings.printStyle || "color";
  const ch = h("input", { type: "checkbox", ...(settings.coverHigh !== false ? { checked: true } : {}) });
  const bt = h("input", { type: "checkbox", "data-setting": "batch", ...(settings.batch ? { checked: true } : {}) });
  const ae = h("input", { type: "checkbox", ...(settings.autoExport !== false ? { checked: true } : {}) });
  const ad = h("input", { type: "checkbox", "data-setting": "autoDownload", ...(settings.autoDownload !== false ? { checked: true } : {}) });
  const dp = h("input", { type: "checkbox", "data-setting": "deskPhoto", ...(settings.deskPhoto !== false ? { checked: true } : {}) });
  const rb = h("input", { type: "checkbox", "data-setting": "reviewBlueprint", ...(settings.reviewBlueprint !== false ? { checked: true } : {}) });

  const saveAll = () => {
    aiKeys = readKeys(keyInputs);
    settings = {
      ...settings,
      password: pw.value,
      pageCount: Math.min(Math.max(Number(pc.value) || 16, 6), 40),
      quality: q.value,
      concurrency: Math.min(Math.max(Number(cc.value) || 2, 1), 4),
      focus: fo.value.trim(),
      productType: dty.value,
      printStyle: ps.value,
      coverHigh: ch.checked,
      batch: bt.checked,
      autoExport: ae.checked,
      autoDownload: ad.checked,
      reviewBlueprint: rb.checked,
      deskPhoto: dp.checked,
      ai: {
        text: { provider: text.sel.value, model: text.model.value.trim() },
        image: { provider: image.sel.value, model: image.model.value.trim() },
        remember: remember.checked,
      },
    };
    saveSettings(settings);
    inputEl = null; // rebuild the form so the quote uses the new settings
    saveKeys(aiKeys, remember.checked);
    toast("Settings saved");
    render();
  };

  return h("div", {},
    h("div", { class: "card" },
      h("div", { class: "row" }, h("h2", { class: "grow" }, "API keys"), h("span", { class: "tag" }, "your own keys")),
      h("p", { class: "muted" }, "Add the keys you have. Morbook uses OpenAI or Gemini for the plan, SEO and text, and fal.ai or OpenAI for covers and pages. With Auto, it picks whichever key is connected."),
      h("div", { style: "display:grid;gap:14px" }, keyInputs.openai.el, keyInputs.gemini.el, keyInputs.fal.el),
      h("label", { class: "row", style: "margin-top:14px;gap:8px;font-weight:800" }, remember, "Remember keys on this device"),
      h("div", { class: "note", style: "margin-top:12px" },
        "Keys are sent with each request to Morbook's server only to call the AI provider; the server never stores them. Without \"Remember\", keys stay in this tab's memory and are cleared when you close it. With it, they are saved in this browser — anyone using this computer could read them. Never paste a key in a chat or email; if one leaks, revoke it in the provider's dashboard.")),
    h("div", { class: "two" }, text.el, image.el),
    h("div", { class: "note", style: "margin-bottom:18px" }, "Pages are typeset by Morbook's code, so spelling on the page is exactly what you write. The image model only draws the cover art and coloring pictures (no text inside them)."),
    h("div", { class: "card" },
      h("h2", { style: "margin-bottom:14px" }, "Production defaults"),
      h("div", { class: "two" },
        h("label", { class: "f" }, "Pages per product (6–40)", pc),
        h("label", { class: "f" }, "Image quality (OpenAI)", q),
        h("label", { class: "f" }, "Pages generated at the same time (1–4)", cc),
        h("label", { class: "f" }, "Default product type", dty),
        h("label", { class: "f" }, "Print style (interior pages)", ps),
        h("label", { class: "f" }, "Extra notes for the planner", fo)),
      h("label", { class: "row", style: "margin-top:12px;gap:8px;font-weight:800" }, bt, "Batch mode: half price, same model and quality (OpenAI images; pages arrive within 24h, usually sooner)"),
      h("label", { class: "row", style: "margin-top:8px;gap:8px;font-weight:800" }, ch, "Make the cover in high quality (recommended)"),
      h("label", { class: "row", style: "margin-top:8px;gap:8px;font-weight:800" }, ae, "Build PDF & ZIP automatically when a product finishes"),
      h("label", { class: "row", style: "margin-top:8px;gap:8px;font-weight:800" }, rb, "Stop after the blueprint so I can review and edit it before pages are built (recommended)"),
      h("label", { class: "row", style: "margin-top:8px;gap:8px;font-weight:800" }, dp, "Desk photo behind the preview images (1 small AI picture per product, about $0.01; off = desk drawn in code)"),
      h("label", { class: "row", style: "margin-top:8px;gap:8px;font-weight:800" }, ad, "Download the ZIP automatically (draft when built, final when marked ready)"),
      h("p", { class: "muted", style: "margin:4px 0 0 26px" }, "The first time, your browser may ask to allow multiple downloads from this site: click Allow."),
      h("label", { class: "f", style: "margin-top:12px" }, "App password (only for the server's own keys)", pw),
      h("p", { class: "muted" }, `Price per page (low / medium / high): gpt-image-1.5 $0.013 / $0.05 / $0.20 · gpt-image-1-mini $0.006 / $0.015 / $0.052 · batch mode halves these. About $${RATES.plan} per plan. Check your OpenAI billing for real costs.`)),
    h("div", { class: "row", style: "justify-content:flex-end;margin-bottom:30px" }, h("button", { class: "btn primary big", onclick: saveAll }, "Save settings")));
}

// ---------- boot ----------
async function boot() {
  $("darkBtn").onclick = () => { settings.dark = !settings.dark; saveSettings(settings); render(); };
  window.addEventListener("hashchange", render);
  window.addEventListener("beforeunload", (e) => {
    if (state.running) {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  state.products = (await store.allProducts()) || [];
  // Pages that were "working" when the tab closed go back to pending (work already saved is kept).
  for (const p of state.products) {
    let changed = false;
    for (const n of Object.keys(p.pageStatus)) if (p.pageStatus[n] === "working") { p.pageStatus[n] = "pending"; changed = true; }
    if (["researching", "generating", "qa", "exporting"].includes(p.status)) { p.status = "queued"; p.stage = "Interrupted — resume to continue"; changed = true; }
    if (changed) await save(p);
  }
  render();
  pollBatches();
  setInterval(pollBatches, 60000);
}
boot();
