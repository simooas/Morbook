// Exports: PDF (US Letter / A4), 4 thumbnails built from real pages, ZIP package.
import { fitBox, paletteOf, fileSafe } from "./parse.js";
import { store } from "./store.js";
import { titleFontFor, styleOf } from "./render.js";

const FORMATS = {
  letter: { w: 8.5, h: 11, name: "US-Letter" },
  a4: { w: 8.27, h: 11.69, name: "A4" },
};

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Image failed to load"));
    img.src = src;
  });
}

async function pageImages(p) {
  const out = [];
  for (const pg of p.plan?.pages || []) {
    const src = await store.getImage(`${p.id}:${pg.n}`);
    out.push({ page: pg, src: src || null });
  }
  return out;
}

async function toJpeg(src, quality = 0.92) {
  const img = await loadImage(src);
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0);
  return { data: c.toDataURL("image/jpeg", quality), w: c.width, h: c.height };
}

export async function buildPdf(p, format = "letter", { only = null } = {}) {
  const f = FORMATS[format] || FORMATS.letter;
  const { PDFDocument, StandardFonts } = window.PDFLib;
  const doc = await PDFDocument.create();
  doc.setTitle(p.plan?.seo?.title || p.title || "Morbook product");
  doc.setCreator("Morbook");
  const W = f.w * 72;
  const H = f.h * 72;
  const margin = 0.25 * 72;
  let font = null;
  for (const { page, src } of (await pageImages(p)).filter((x) => !only || only.includes(x.page.n))) {
    const pdfPage = doc.addPage([W, H]);
    if (!src) {
      font = font || (await doc.embedFont(StandardFonts.Helvetica));
      const msg = `Page ${page.n} - not generated yet`;
      pdfPage.drawText(msg, { x: W / 2 - font.widthOfTextAtSize(msg, 14) / 2, y: H / 2, size: 14, font });
      continue;
    }
    const j = await toJpeg(src);
    const img = await doc.embedJpg(j.data);
    const box = fitBox(j.w, j.h, margin, margin, W - margin * 2, H - margin * 2);
    pdfPage.drawImage(img, { x: box.x, y: box.y, width: box.w, height: box.h });
  }
  const bytes = await doc.save();
  return new Blob([bytes], { type: "application/pdf" });
}

// ---------- thumbnails (2000×2000, built from the real pages) ----------
// Mockup style: real pages laid on a desk, big title, factual badges and a page-count star.
// The desk is either one AI photo with no paper and no text (scene) or a wood desk drawn here.

const S = 2000;
const DARK = "#1d1b2e";
let TITLE_FONT = titleFontFor("classic"); // set per product from its design style

function shadowed(g, fn, strong = false) {
  g.save();
  g.shadowColor = strong ? "rgba(0,0,0,.38)" : "rgba(0,0,0,.22)";
  g.shadowBlur = strong ? 60 : 40;
  g.shadowOffsetX = strong ? 10 : 0;
  g.shadowOffsetY = strong ? 28 : 18;
  fn();
  g.restore();
}

// A sheet of paper with the page on it, centered at (cx, cy), width w, A4 ratio.
function sheet(g, img, cx, cy, w, angle = 0) {
  const h = w * 1.414;
  g.save();
  g.translate(cx, cy);
  g.rotate((angle * Math.PI) / 180);
  shadowed(g, () => {
    g.fillStyle = "#fff";
    g.fillRect(-w / 2, -h / 2, w, h);
  }, true);
  const b = fitBox(img.naturalWidth, img.naturalHeight, -w / 2, -h / 2, w, h);
  g.drawImage(img, b.x, b.y, b.w, b.h);
  g.restore();
}

// Kept for old callers: a page inside a box (x, y = top-left).
function drawPage(g, img, x, y, w, h, angle = 0) {
  sheet(g, img, x + w / 2, y + h / 2, Math.min(w, h / 1.414), angle);
}

function seeded(seed) {
  let a = seed >>> 0 || 7;
  return () => ((a = (Math.imul(a, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// Wood desk drawn in code, with a few supplies (used when there is no desk photo).
function woodDesk(g, x, y, w, h, palette) {
  const r = seeded(42);
  const grd = g.createLinearGradient(0, y, 0, y + h);
  grd.addColorStop(0, "#e9c99a");
  grd.addColorStop(1, "#d8ae76");
  g.fillStyle = grd;
  g.fillRect(x, y, w, h);
  for (let i = 0; i < 70; i++) {
    const yy = y + r() * h;
    g.strokeStyle = `rgba(120,72,30,${0.05 + r() * 0.08})`;
    g.lineWidth = 2 + r() * 5;
    g.beginPath();
    g.moveTo(x, yy);
    for (let xx = x; xx <= x + w; xx += 100) g.lineTo(xx, yy + Math.sin(xx / 260 + i) * 10);
    g.stroke();
  }
  for (let i = 0; i < 6; i++) {
    const t = i < 3 ? 0 : 1;
    const px = t ? x + w - 120 - r() * 160 : x + 60 + r() * 160;
    const py = y + 120 + r() * (h - 240);
    pencil(g, px, py, 380, (t ? 1 : -1) * (70 + r() * 30), palette[i % 3]);
  }
  for (let i = 0; i < 14; i++) {
    const edge = i % 2 ? x + 40 + r() * 220 : x + w - 40 - r() * 220;
    starShape(g, edge, y + 80 + r() * (h - 160), 26 + r() * 20, i % 3 ? "#f3c64b" : palette[2]);
  }
}

function pencil(g, x, y, len, angle, color) {
  g.save();
  g.translate(x, y);
  g.rotate((angle * Math.PI) / 180);
  shadowed(g, () => {
    g.fillStyle = color;
    g.fillRect(-len / 2, -16, len * 0.82, 32);
  });
  g.fillStyle = "#f2d4a0";
  g.beginPath();
  g.moveTo(len * 0.32, -16);
  g.lineTo(len / 2, 0);
  g.lineTo(len * 0.32, 16);
  g.fill();
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(len * 0.45, -5);
  g.lineTo(len / 2, 0);
  g.lineTo(len * 0.45, 5);
  g.fill();
  g.fillStyle = "#f4a6b5";
  g.fillRect(-len / 2 - 28, -16, 28, 32);
  g.restore();
}

function starShape(g, cx, cy, r, color) {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.closePath();
  g.fillStyle = color;
  g.fill();
}

function desk(g, scene, palette, y = 0) {
  if (scene) {
    const s = Math.max(S / scene.naturalWidth, (S - y) / scene.naturalHeight);
    const dw = scene.naturalWidth * s;
    const dh = scene.naturalHeight * s;
    g.save();
    g.beginPath();
    g.rect(0, y, S, S - y);
    g.clip();
    g.drawImage(scene, (S - dw) / 2, y + (S - y - dh) / 2, dw, dh);
    g.restore();
  } else woodDesk(g, 0, y, S, S - y, palette);
}

function wrapLines(g, text, maxW) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let cur = "";
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (g.measureText(t).width > maxW && cur) {
      lines.push(cur);
      cur = w;
    } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

// Big outlined title, one palette color per line. Returns the y under it.
function bigTitle(g, text, colors, y, { maxW = 1800, size = 230, maxLines = 2, min = 90 } = {}) {
  let s = size;
  let lines;
  for (;;) {
    g.font = TITLE_FONT.replace("{size}", s);
    lines = wrapLines(g, text, maxW);
    if (lines.length <= maxLines || s <= min) break;
    s -= 10;
  }
  if (lines.length === 2) {
    // Balance two lines so the title does not end with one short word.
    const words = String(text).split(/\s+/);
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const l = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
      const wmax = Math.max(...l.map((x) => g.measureText(x).width));
      if (wmax <= maxW && (!best || wmax < best.w)) best = { l, w: wmax };
    }
    if (best) lines = best.l;
  }
  g.textAlign = "center";
  g.textBaseline = "top";
  g.lineJoin = "round";
  lines.slice(0, maxLines).forEach((l, i) => {
    const yy = y + i * s * 1.02;
    g.save();
    g.shadowColor = "rgba(0,0,0,.25)";
    g.shadowOffsetY = 10;
    g.shadowBlur = 0;
    g.lineWidth = s * 0.16;
    g.strokeStyle = DARK;
    g.strokeText(l, S / 2, yy);
    g.restore();
    g.fillStyle = colors[i % colors.length];
    g.fillText(l, S / 2, yy);
  });
  g.textAlign = "left";
  return y + Math.min(lines.length, maxLines) * s * 1.02;
}

function headline(g, text, color, y, maxW = 1760, size = 150, maxLines = 2) {
  return bigTitle(g, text, [color], y, { maxW, size, maxLines, min: 60 });
}

// White pill with a dark outline and a check mark.
function pill(g, text, cx, cy, color) {
  g.font = `800 62px Nunito, sans-serif`;
  const w = g.measureText(text).width + 170;
  const h = 112;
  const x = cx - w / 2;
  const y = cy - h / 2;
  shadowed(g, () => {
    g.fillStyle = "#fff";
    g.beginPath();
    g.roundRect(x, y, w, h, h / 2);
    g.fill();
  });
  g.lineWidth = 6;
  g.strokeStyle = DARK;
  g.beginPath();
  g.roundRect(x, y, w, h, h / 2);
  g.stroke();
  g.fillStyle = color;
  g.beginPath();
  g.arc(x + 62, cy, 36, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#fff";
  g.lineWidth = 10;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(x + 46, cy + 2);
  g.lineTo(x + 58, cy + 15);
  g.lineTo(x + 80, cy - 13);
  g.stroke();
  g.fillStyle = DARK;
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.fillText(text, x + 118, cy + 3);
  g.textBaseline = "top";
  return w;
}

function pillRow(g, labels, cy, colors) {
  g.font = `800 62px Nunito, sans-serif`;
  const widths = labels.map((t) => g.measureText(t).width + 170);
  const gap = 30;
  let total = widths.reduce((a, b) => a + b, 0) + gap * (labels.length - 1);
  while (total > S - 80 && labels.length > 1) {
    labels = labels.slice(0, -1);
    widths.pop();
    total = widths.reduce((a, b) => a + b, 0) + gap * (labels.length - 1);
  }
  let x = (S - total) / 2;
  labels.forEach((t, i) => {
    pill(g, t, x + widths[i] / 2, cy, colors[i % colors.length]);
    x += widths[i] + gap;
  });
}

// Burst badge (page count, grades).
function burst(g, cx, cy, r, color, lines, sizes) {
  shadowed(g, () => {
    g.beginPath();
    for (let i = 0; i < 40; i++) {
      const a = (Math.PI * 2 * i) / 40 - Math.PI / 2;
      const rr = i % 2 ? r * 0.88 : r;
      g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    g.closePath();
    g.fillStyle = color;
    g.fill();
  });
  g.lineWidth = 8;
  g.strokeStyle = "#fff";
  g.beginPath();
  g.arc(cx, cy, r * 0.76, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  const total = sizes.reduce((a, b) => a + b, 0);
  let y = cy - total / 2;
  lines.forEach((l, i) => {
    let s = sizes[i];
    g.font = `${s}px "Poetsen One", Nunito, sans-serif`;
    while (g.measureText(l).width > r * 1.4 && s > 30) {
      s -= 4;
      g.font = `${s}px "Poetsen One", Nunito, sans-serif`;
    }
    g.fillText(l, cx, y + sizes[i] / 2);
    y += sizes[i];
  });
  g.textAlign = "left";
  g.textBaseline = "top";
}

function shortTitle(p) {
  const t = p.plan?.product?.title || p.plan?.seo?.title || p.title || "";
  return t.split(/[|–—:(]/)[0].trim().slice(0, 60);
}

const gradeText = (grade) => String(grade || "").replace(/^grades?\s*/i, "").trim();

// Picks varied pages: one of each layout first, then the rest.
function varied(list) {
  const seen = new Set();
  const first = [];
  const rest = [];
  for (const it of list) {
    const k = it.page.layout || it.page.kind;
    (seen.has(k) ? rest : first).push(it);
    seen.add(k);
  }
  return [...first, ...rest];
}

export async function buildThumbnails(p, { scene = null } = {}) {
  await document.fonts.ready;
  const pal = paletteOf(p.plan);
  const [c1, c2, c3] = pal;
  TITLE_FONT = titleFontFor(styleOf(p.plan));
  const items = (await pageImages(p)).filter((i) => i.src);
  if (!items.length) throw new Error("Generate some pages first");
  const imgs = await Promise.all(items.map((i) => loadImage(i.src)));
  const all = items.map((it, i) => ({ ...it, img: imgs[i] }));
  const student = all.filter((it) => it.page.kind === "activity" || it.page.kind === "coloring");
  // Activity pages first (they show the most), coloring pages after.
  const ordered = [...student.filter((it) => it.page.kind === "activity"), ...student.filter((it) => it.page.kind !== "activity")];
  const pool = varied(ordered.length ? ordered : all);
  const coverIt = all.find((i) => i.page.kind === "cover");
  const cover = coverIt ? coverIt.img : pool[0].img;
  const total = p.plan.pages.length;
  const hasKey = p.plan.pages.some((pg) => pg.kind === "answer_key");
  const hasTeacher = p.plan.pages.some((pg) => pg.kind === "directions");
  const grade = gradeText(p.plan?.product?.gradeLevel);
  const title = shortTitle(p);
  const pick = (i) => pool[i % pool.length].img;
  const badges = ["PRINT & GO", hasKey ? "ANSWER KEY" : null, hasTeacher ? "TEACHER GUIDE" : null, `${pool.length} ACTIVITIES`].filter(Boolean);

  const make = (draw) => {
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const g = c.getContext("2d");
    g.textBaseline = "top";
    draw(g);
    return c.toDataURL("image/png");
  };

  const out = [];

  // 1 HERO: title, badges, cover with pages fanned on a desk, page-count star, grade seal.
  out.push({
    name: "1-hero.png",
    label: "Hero",
    src: make((g) => {
      g.fillStyle = "#fff";
      g.fillRect(0, 0, S, S);
      const bottom = bigTitle(g, title, [c1, c2, c3], 60, { size: 240, maxLines: 2, maxW: 1840 });
      const deskTop = Math.max(bottom + 30, 560);
      desk(g, scene, pal, deskTop);
      g.fillStyle = "rgba(0,0,0,.10)";
      g.fillRect(0, deskTop, S, 10);
      pillRow(g, badges.slice(0, 3), deskTop + 85, [c1, c2, c3]);
      const top = deskTop + 190;
      const w = Math.min(820, (S - top - 40) / 1.414);
      const cy = top + (w * 1.414) / 2;
      sheet(g, pick(1), S / 2 - w * 0.78, cy + 60, w * 0.86, -7);
      sheet(g, pick(2), S / 2 + w * 0.78, cy + 60, w * 0.86, 7);
      sheet(g, cover, S / 2, cy, w, 0);
      burst(g, 300, S - 300, 250, "#e0262e", [String(total), "Pages"], [190, 100]);
      if (grade) burst(g, S - 250, S - 330, 210, "#5f7a6d", ["Grades", grade], [80, 110]);
    }),
  });

  // 2 CLOSE-UP: one real page large on the desk.
  out.push({
    name: "2-close-up.png",
    label: "Close-up",
    src: make((g) => {
      desk(g, scene, pal, 0);
      const w = 1180;
      sheet(g, pool[0].img, S / 2 + 40, S / 2 + 60, w, -4);
    }),
  });

  // 3 SPREAD: center page with four pages around it.
  out.push({
    name: "3-spread.png",
    label: "Spread",
    src: make((g) => {
      desk(g, scene, pal, 0);
      const w = 760;
      sheet(g, pick(1), 420, 560, w, -4);
      sheet(g, pick(2), S - 420, 520, w, 5);
      sheet(g, pick(3), 400, S - 470, w, 4);
      sheet(g, pick(4), S - 400, S - 500, w, -5);
      sheet(g, pick(0), S / 2, S / 2 + 20, 900, 0);
    }),
  });

  // 4 WHAT'S INSIDE: grid of pages on the desk.
  out.push({
    name: "4-whats-inside.png",
    label: "What's inside",
    src: make((g) => {
      desk(g, scene, pal, 0);
      g.fillStyle = "rgba(255,255,255,.92)";
      g.beginPath();
      g.roundRect(160, 50, S - 320, 280, 140);
      g.fill();
      bigTitle(g, "What's Inside", [c1], 90, { size: 190, maxLines: 1 });
      const n = Math.min(pool.length, 6);
      const cols = n <= 4 ? 2 : 3;
      const rows = Math.ceil(n / cols);
      const cellW = 1840 / cols;
      const cellH = (S - 380 - 230) / rows;
      for (let i = 0; i < n; i++) {
        const w = Math.min((cellH - 50) / 1.414, cellW - 60);
        const cx = 80 + (i % cols) * cellW + cellW / 2;
        const cy = 380 + Math.floor(i / cols) * cellH + cellH / 2;
        sheet(g, pool[i].img, cx, cy, w, i % 2 ? 2 : -2);
      }
      const label = `${total} printable pages${grade ? ` · Grades ${grade}` : ""}`;
      g.font = `800 70px Nunito, sans-serif`;
      const tw = g.measureText(label).width + 120;
      g.fillStyle = c1;
      g.beginPath();
      g.roundRect((S - tw) / 2, S - 180, tw, 120, 60);
      g.fill();
      g.fillStyle = "#fff";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(label, S / 2, S - 118);
      g.textAlign = "left";
      g.textBaseline = "top";
    }),
  });

  return out;
}

// Prompt for the desk photo: no paper and no text, so every page in the preview is a real page.
export function scenePrompt(plan) {
  const theme = plan?.product?.theme ? ` A few small decorations that fit the theme "${String(plan.product.theme).slice(0, 80)}" near the edges.` : "";
  return `Top-down flat lay photo of a light natural wooden classroom desk. School supplies only along the outer edges: colored pencils, crayons, paper clips, an eraser, small paper stars, safety scissors.${theme} The whole center of the desk is empty bare wood. Absolutely NO paper, NO books, NO worksheets, NO text, NO letters, NO numbers, NO logos, NO people. Soft natural daylight, realistic photo, high detail.`;
}

// The pages a TPT preview file shows: cover and one page of each activity type.
export function previewPages(plan) {
  const pages = plan?.pages || [];
  const cover = pages.filter((pg) => pg.kind === "cover").slice(0, 1);
  const seen = new Set();
  const picks = [];
  for (const pg of pages) {
    if (pg.kind !== "activity" && pg.kind !== "coloring") continue;
    const k = pg.layout || pg.kind;
    if (seen.has(k)) continue;
    seen.add(k);
    picks.push(pg);
  }
  return [...cover, ...picks.slice(0, 5)].map((pg) => pg.n);
}

// ---------- ZIP ----------

export function listingText(p) {
  const pl = p.plan || {};
  const pr = pl.product || {};
  return [
    `TITLE (${(pl.seo?.title || "").length}/75):`,
    pl.seo?.title || "",
    "",
    "DESCRIPTION:",
    pl.description || "",
    "",
    `SUBJECTS: ${(pr.subjects || []).join(", ")}`,
    `TAGS: ${(pr.tags || []).join(", ")}`,
    `GRADES: ${pr.gradeLevel || ""}`,
    `SECONDARY KEYWORDS: ${(pl.seo?.secondary || []).join(", ")}`,
    `LONG-TAIL: ${pl.seo?.longTail || ""}`,
    "",
    `REFERENCE: ${p.title} — ${p.link}`,
    "",
    "Verify subjects and tags against TPT's taxonomy before publishing.",
    "TPT's AI policy: titles and descriptions must be your own words (not pasted from AI), and resources must reflect your own instructional design. See Reports/ai-use.txt for what AI drafted in this product.",
  ].join("\n");
}

const pad = (n) => String(n).padStart(2, "0");

// Builds the ZIP from files that really exist. Returns { blob, name, expected }.
export async function buildZip(p, { pdfA4, pdfLetter, thumbs = [], report = "", aiUse = "", pptx = null, previewPdf = null }) {
  const zip = new JSZip();
  const base = fileSafe(p.plan?.product?.title || p.title).replace(/ /g, "_");
  const root = zip.folder(base);
  const expected = [];
  const add = (path, data, opts) => {
    root.file(path, data, opts);
    expected.push(`${base}/${path}`);
  };

  if (pdfA4) add(`PDF/${base}_A4.pdf`, pdfA4);
  if (pdfLetter) add(`PDF/${base}_US-Letter.pdf`, pdfLetter);
  if (pptx) {
    add(`Editable/${base}_editable.pptx`, pptx);
    add(
      `Editable/how-to-edit.txt`,
      [
        "EDITABLE VERSION (PowerPoint .pptx)",
        "",
        "Open it in PowerPoint, Google Slides (File > Import / Upload) or Keynote.",
        "Each slide is one page. Every text is a normal text box: click it and type.",
        "The page design (borders, banners, pictures, puzzle grids) is the slide background.",
        "Word-search letters and mazes are part of the background on purpose: if you change the words, use \"Edit content\" in Morbook so the puzzle and the answer key are rebuilt together.",
        "",
        "Fonts: install the free Google Fonts \"Poetsen One\" and \"Nunito\" for the exact look; otherwise your app uses a similar font.",
        "When you are done: File > Export / Download > PDF. Page size is A4 portrait.",
      ].join("\n")
    );
  }

  const items = await pageImages(p);
  const keyLines = [];
  const guideLines = [];
  for (const { page, src } of items) {
    if (page.answer) keyLines.push(`Page ${page.n} — ${page.title}\n${page.answer}\n`);
    if (!src) continue;
    const b64 = src.split(",")[1];
    add(`PNG_Pages/page-${pad(page.n)}_${page.kind}.png`, b64, { base64: true });
    if (page.kind === "cover") add(`Cover/cover.png`, b64, { base64: true });
    if (page.kind === "answer_key") add(`Answer_Key/answer-key-page-${pad(page.n)}.png`, b64, { base64: true });
    if (page.kind === "directions") {
      add(`Teacher_Guide/teacher-directions-page-${pad(page.n)}.png`, b64, { base64: true });
      guideLines.push(`Page ${page.n} — ${page.title}`);
    }
  }
  if (keyLines.length) add(`Answer_Key/answer-key.txt`, keyLines.join("\n"));
  if (guideLines.length || p.plan?.product?.teacherPrep) {
    add(
      `Teacher_Guide/teacher-guide.txt`,
      [`Teacher preparation: ${p.plan?.product?.teacherPrep || ""}`, "", "Teacher pages:", ...guideLines].join("\n")
    );
  }
  if (previewPdf) add(`Preview/${base}_PREVIEW.pdf`, previewPdf);
  for (const t of thumbs) add(`Preview/${t.name}`, t.src.split(",")[1], { base64: true });
  if (p.plan?.previewPlan) add(`Preview/preview-plan.txt`, p.plan.previewPlan);

  add(`SEO/listing.txt`, listingText(p));
  add(
    `SEO/metadata.json`,
    JSON.stringify(
      { title: p.plan?.seo?.title, description: p.plan?.description, subjects: p.plan?.product?.subjects, tags: p.plan?.product?.tags, grades: p.plan?.product?.gradeLevel, secondary: p.plan?.seo?.secondary, longTail: p.plan?.seo?.longTail },
      null,
      2
    )
  );
  if (report) add(`Reports/production-report.txt`, report);
  if (aiUse) add(`Reports/ai-use.txt`, aiUse);
  add(
    `Reports/page-prompts.txt`,
    (p.plan?.pages || []).map((pg) => `--- ${pg.n}. ${pg.title} (${pg.kind})\n${pg.prompt}`).join("\n\n")
  );
  add(`Reports/plan.json`, JSON.stringify(p.plan, null, 2));

  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } });
  return { blob, name: `${base}_${p.ready ? "COMPLETE" : "DRAFT"}.zip`, expected };
}

// Save a file. The link stays valid for 2 minutes: big ZIPs can take a while
// to start saving, and revoking it too early made some downloads fail.
export function download(blob, name) {
  if (!(blob instanceof Blob)) throw new Error("File is missing — click Re-export");
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 120000);
}

export { FORMATS };
