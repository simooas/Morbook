// Draws every page in code on a 1414x2000 canvas (A4 portrait).
// Text, layout, puzzles and answer keys are made here, not by an image model;
// AI pictures are used only as illustrations (cover art, coloring line art).
import { wordSearch, maze, matchingOrder, hashString } from "./puzzles.js";

export const W = 1414;
export const H = 2000;
const M = 70; // outer margin
const INK = "#24223a";
const SOFT = "#6b6880";
const BODY_FONT = "Nunito, sans-serif";

export const LAYOUTS = ["cover", "directions", "word_search", "maze", "matching", "questions", "writing", "cards", "coloring", "sort", "fill_blank", "trace", "draw_write", "trace_lines", "cut_lines", "dot_to_dot", "count_objects", "answer_key"];

// Design styles: each one has its own frame, title banner, cover pattern and title font,
// so books don't all look alike. Body text stays Nunito for readability.
export const STYLES = {
  classic: { name: "Classic", font: '"Poetsen One"', weight: 400 },
  bubbly: { name: "Bubbly clouds", font: '"Fredoka"', weight: 700 },
  notebook: { name: "Notebook", font: '"Patrick Hand"', weight: 400 },
  dots: { name: "Polka dots", font: '"Chewy"', weight: 400 },
  modern: { name: "Modern bold", font: '"Baloo 2"', weight: 800 },
  ribbon: { name: "Ribbon", font: '"Luckiest Guy"', weight: 400 },
};
export const styleOf = (plan) => (STYLES[plan?.style] ? plan.style : Object.keys(STYLES)[hashString(plan?.product?.title || "") % 6]);
export const titleFontFor = (style) => {
  const st = STYLES[style] || STYLES.classic;
  return `${st.weight} {size}px ${st.font}, Nunito, sans-serif`;
};
let TITLE = titleFontFor("classic");

// Ready-made palettes (first color: strong enough for white text on it).
export const PALETTES = {
  Ocean: ["#1e6fb8", "#ff8a5b", "#2bb3a3"],
  Berry: ["#8e44ad", "#e84a7f", "#f5a623"],
  Forest: ["#2e7d4f", "#f2a541", "#8a5a3c"],
  Candy: ["#d6457f", "#4aa3df", "#f6b93b"],
  Sunset: ["#d9480f", "#f3a712", "#6c4ab6"],
  Mint: ["#12897b", "#5a5bd4", "#f9a03f"],
  Primary: ["#2d6cdf", "#e63946", "#f4b400"],
  Winter: ["#1d4e89", "#4cc9f0", "#7b2cbf"],
  Earth: ["#9c4f1b", "#606c38", "#e0a458"],
  Grape: ["#5f2a84", "#e05780", "#2ec4b6"],
};

function rgbOf(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  const n = m ? parseInt(m[1], 16) : 0x333333;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (rgb) => "#" + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
export const tint = (hex, k) => toHex(rgbOf(hex).map((v) => v + (255 - v) * k));
export const shade = (hex, k) => toHex(rgbOf(hex).map((v) => v * k));
// Text color that stays readable on a fill color.
export function onColor(hex) {
  const [r, g, b] = rgbOf(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? INK : "#fff";
}
// Layouts that need an AI illustration.
export const NEEDS_ART = new Set(["cover", "coloring"]);
// Layouts the answer key covers.
export const GRADED = ["word_search", "maze", "matching", "questions", "sort", "fill_blank", "dot_to_dot", "count_objects"];

// ---------- helpers ----------

function canvas() {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, W, H);
  g.textBaseline = "top";
  return { c, g };
}

function rrect(g, x, y, w, h, r) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
}

function font(g, size, { title = false, weight = 700 } = {}) {
  g.font = title ? TITLE.replace("{size}", size) : `${weight} ${size}px ${BODY_FONT}`;
}

export function wrap(g, text, maxW) {
  const out = [];
  for (const para of String(text || "").split("\n")) {
    let cur = "";
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const t = cur ? `${cur} ${w}` : w;
      if (g.measureText(t).width > maxW && cur) {
        out.push(cur);
        cur = w;
      } else cur = t;
    }
    out.push(cur);
  }
  return out;
}

// Writes wrapped text, shrinking it until it fits maxLines; returns the y after it.
function textBlock(g, text, x, y, maxW, { size = 34, min = 22, maxLines = 3, color = INK, align = "left", title = false, weight = 700, lh = 1.3 } = {}) {
  let s = size;
  let lines;
  for (;;) {
    font(g, s, { title, weight });
    lines = wrap(g, text, maxW);
    if (lines.length <= maxLines || s <= min) break;
    s -= 2;
  }
  g.fillStyle = color;
  if (g._rec && !g._fixed) {
    // Editable export: one text box for the whole block instead of drawn pixels.
    g._rec.push({ text: lines.length <= maxLines ? String(text) : lines.slice(0, maxLines).join("\n"), lines: Math.min(lines.length, maxLines), x, y, w: maxW, size: s, lh, font: g.font, color: g.fillStyle, align, block: true });
    return y + Math.min(lines.length, maxLines) * s * lh;
  }
  g.textAlign = align;
  const ax = align === "center" ? x + maxW / 2 : x;
  lines.slice(0, maxLines).forEach((l, i) => g.fillText(l, ax, y + i * s * lh));
  g.textAlign = "left";
  return y + Math.min(lines.length, maxLines) * s * lh;
}

function star(g, cx, cy, r, color) {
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

// Page frame shared by every interior page: border, title banner, name line, footer.
function frameClassic(g, page, ctx, { nameLine = true, bw = false } = {}) {
  const [c1, c2, c3] = bw ? ["#333", "#777", "#999"] : ctx.palette;
  g.lineWidth = 10;
  g.strokeStyle = c1;
  rrect(g, M / 2, M / 2, W - M, H - M, 40);
  g.stroke();
  // corner stars
  for (const [x, y, col] of [[M + 10, M + 10, c2], [W - M - 10, M + 10, c3], [M + 10, H - M - 10, c3], [W - M - 10, H - M - 10, c2]]) star(g, x, y, 26, bw ? "#bbb" : col);
  let y = M + 30;
  if (nameLine) y = nameDate(g, y);
  // title banner
  const bh = 120;
  g.fillStyle = bw ? "#fff" : c1;
  rrect(g, M + 40, y, W - 2 * M - 80, bh, 60);
  g.fill();
  if (bw) {
    g.lineWidth = 5;
    g.strokeStyle = "#333";
    g.stroke();
  }
  textBlock(g, page.title, M + 90, y + 26, W - 2 * M - 180, { size: 62, min: 34, maxLines: 1, color: bw ? INK : onColor(c1), align: "center", title: true });
  y += bh + 30;
  if (page.instructions) {
    y = textBlock(g, page.instructions, M + 60, y, W - 2 * M - 120, { size: 36, min: 26, maxLines: 3, align: "center", weight: 800 }) + 24;
  }
  pageNumber(g, page);
  return y;
}


const BW = ["#333", "#777", "#999"];

function nameDate(g, y, x1 = M + 50, x2 = W - M - 50) {
  font(g, 28, { weight: 700 });
  g.fillStyle = SOFT;
  g.fillText("Name: ______________________", x1, y);
  g.textAlign = "right";
  g.fillText("Date: ____________", x2, y);
  g.textAlign = "left";
  return y + 60;
}

function pageNumber(g, page, color = SOFT, y = H - M - 40) {
  font(g, 22, { weight: 700 });
  g.fillStyle = color;
  g.textAlign = "center";
  g.fillText(String(page.n), W / 2, y);
  g.textAlign = "left";
}

function instructionsBlock(g, page, y) {
  if (!page.instructions) return y;
  return textBlock(g, page.instructions, M + 60, y, W - 2 * M - 120, { size: 36, min: 26, maxLines: 3, align: "center", weight: 800 }) + 24;
}

// Cloud-shaped path (rounded body with bumps on top and bottom).
function cloudPath(g, x, y, w, h) {
  g.beginPath();
  g.roundRect(x, y + h * 0.14, w, h * 0.72, h * 0.36);
  const n = Math.max(3, Math.round(w / 170));
  for (let i = 0; i < n; i++) {
    const cx = x + (w * (i + 0.5)) / n;
    const r = h * (i % 2 ? 0.26 : 0.3);
    g.moveTo(cx + r, y + h * 0.26);
    g.arc(cx, y + h * 0.26, r, 0, Math.PI * 2);
    g.moveTo(cx + r * 0.9, y + h * 0.76);
    g.arc(cx, y + h * 0.76, r * 0.9, 0, Math.PI * 2);
  }
}

function frameBubbly(g, page, ctx, { nameLine = true, bw = false } = {}) {
  const [c1, c2, c3] = bw ? BW : ctx.palette;
  if (!bw) {
    g.fillStyle = tint(c3, 0.82);
    g.fillRect(0, 0, W, H);
    g.fillStyle = "#fff";
    rrect(g, M / 2 + 8, M / 2 + 8, W - M - 16, H - M - 16, 80);
    g.fill();
  }
  g.lineWidth = 16;
  g.strokeStyle = c1;
  rrect(g, M / 2, M / 2, W - M, H - M, 80);
  g.stroke();
  g.setLineDash([2, 22]);
  g.lineCap = "round";
  g.lineWidth = 10;
  g.strokeStyle = c2;
  rrect(g, M / 2 + 30, M / 2 + 30, W - M - 60, H - M - 60, 60);
  g.stroke();
  g.setLineDash([]);
  g.lineCap = "butt";
  let y = M + 40;
  if (nameLine) y = nameDate(g, y);
  const bh = 140;
  g.fillStyle = bw ? "#e6e6e6" : c2;
  cloudPath(g, M + 60, y, W - 2 * M - 120, bh);
  g.fill();
  textBlock(g, page.title, M + 130, y + 36, W - 2 * M - 260, { size: 64, min: 34, maxLines: 1, color: bw ? INK : onColor(c2), align: "center", title: true });
  y += bh + 30;
  y = instructionsBlock(g, page, y);
  pageNumber(g, page);
  return y;
}

function frameNotebook(g, page, ctx, { nameLine = true, bw = false } = {}) {
  const [c1, c2] = bw ? BW : ctx.palette;
  g.lineWidth = 4;
  g.strokeStyle = "#c9c6d6";
  rrect(g, M / 2, M / 2, W - M, H - M, 16);
  g.stroke();
  // binder holes and margin line
  for (let yy = 240; yy < H - 200; yy += 420) {
    g.fillStyle = "#eceaf2";
    g.beginPath();
    g.arc(M + 8, yy, 20, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#c9c6d6";
    g.lineWidth = 3;
    g.stroke();
  }
  g.strokeStyle = bw ? "#999" : "#ef8a8a";
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(M + 50, M / 2);
  g.lineTo(M + 50, H - M / 2);
  g.stroke();
  let y = M + 30;
  if (nameLine) y = nameDate(g, y, M + 80);
  // sticky-note title with a strip of tape
  const nw = W - 2 * M - 220;
  const nx = (W - nw) / 2;
  g.save();
  g.translate(W / 2, y + 65);
  g.rotate((-1.2 * Math.PI) / 180);
  g.translate(-W / 2, -(y + 65));
  g.save();
  g.shadowColor = "rgba(0,0,0,.18)";
  g.shadowBlur = 18;
  g.shadowOffsetY = 8;
  g.fillStyle = bw ? "#fff" : c1;
  g.fillRect(nx, y, nw, 130);
  g.restore();
  if (bw) {
    g.lineWidth = 4;
    g.strokeStyle = "#333";
    g.strokeRect(nx, y, nw, 130);
  }
  g.fillStyle = bw ? "rgba(0,0,0,.12)" : "rgba(255,255,255,.55)";
  g.fillRect(W / 2 - 90, y - 22, 180, 46);
  textBlock(g, page.title, nx + 40, y + 30, nw - 80, { size: 70, min: 36, maxLines: 1, color: bw ? INK : onColor(c1), align: "center", title: true });
  g.restore();
  y += 160;
  if (page.instructions) y = textBlock(g, page.instructions, M + 90, y, W - 2 * M - 140, { size: 36, min: 26, maxLines: 3, align: "center", weight: 800, color: bw ? INK : shade(c2, 0.7) }) + 24;
  pageNumber(g, page);
  return y;
}

function frameDots(g, page, ctx, { nameLine = true, bw = false } = {}) {
  const [c1, c2, c3] = bw ? BW : ctx.palette;
  const cols = [c1, c2, c3];
  const inset = M / 2 + 6;
  let k = 0;
  const dot = (x, y) => {
    g.fillStyle = bw ? "#bbb" : cols[k++ % 3];
    g.beginPath();
    g.arc(x, y, 13, 0, Math.PI * 2);
    g.fill();
  };
  for (let x = inset; x <= W - inset; x += 62) {
    dot(x, inset);
    dot(x, H - inset);
  }
  for (let y = inset + 62; y < H - inset - 30; y += 62) {
    dot(inset, y);
    dot(W - inset, y);
  }
  let y = M + 40;
  if (nameLine) y = nameDate(g, y);
  // scalloped banner
  const bx = M + 40;
  const bw2 = W - 2 * M - 80;
  const bh = 120;
  const n = Math.round(bw2 / 60);
  const r = bw2 / n / 2;
  g.fillStyle = bw ? "#fff" : c1;
  g.beginPath();
  g.roundRect(bx, y, bw2, bh, [30, 30, 0, 0]);
  for (let i = 0; i < n; i++) {
    g.moveTo(bx + r * (2 * i + 2), y + bh - 1);
    g.arc(bx + r * (2 * i + 1), y + bh - 1, r, 0, Math.PI);
  }
  g.fill();
  if (bw) {
    g.lineWidth = 4;
    g.strokeStyle = "#333";
    g.stroke();
  }
  textBlock(g, page.title, bx + 50, y + 22, bw2 - 100, { size: 66, min: 34, maxLines: 1, color: bw ? INK : onColor(c1), align: "center", title: true });
  y += bh + r + 30;
  y = instructionsBlock(g, page, y);
  pageNumber(g, page);
  return y;
}

function frameModern(g, page, ctx, { nameLine = true, bw = false } = {}) {
  const [c1, c2, c3] = bw ? BW : ctx.palette;
  const band = 190;
  g.fillStyle = bw ? "#333" : c1;
  g.fillRect(0, 0, W, band);
  g.fillStyle = bw ? "#999" : c2;
  g.fillRect(0, band, W, 16);
  g.fillStyle = bw ? "#777" : c3;
  g.beginPath();
  g.arc(W - 120, 40, 150, 0, Math.PI * 2);
  g.fill();
  textBlock(g, page.title, M + 10, 54, W - 2 * M - 230, { size: 80, min: 38, maxLines: 1, color: bw ? "#fff" : onColor(c1), align: "left", title: true });
  let y = band + 50;
  if (nameLine) y = nameDate(g, y, M + 10, W - M - 10);
  if (page.instructions) y = textBlock(g, page.instructions, M + 10, y, W - 2 * M - 20, { size: 36, min: 26, maxLines: 3, align: "left", weight: 800 }) + 24;
  g.fillStyle = bw ? "#333" : c1;
  g.fillRect(0, H - 60, W, 60);
  pageNumber(g, page, bw ? "#fff" : onColor(c1), H - 46);
  return y;
}

function frameRibbon(g, page, ctx, { nameLine = true, bw = false } = {}) {
  const [c1, c2, c3] = bw ? BW : ctx.palette;
  g.lineWidth = 7;
  g.strokeStyle = c3;
  rrect(g, M / 2, M / 2, W - M, H - M, 24);
  g.stroke();
  g.lineWidth = 2.5;
  rrect(g, M / 2 + 16, M / 2 + 16, W - M - 32, H - M - 32, 16);
  g.stroke();
  g.fillStyle = bw ? "#bbb" : c2;
  for (const [x, y, dx, dy] of [[M / 2, M / 2, 1, 1], [W - M / 2, M / 2, -1, 1], [M / 2, H - M / 2, 1, -1], [W - M / 2, H - M / 2, -1, -1]]) {
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + dx * 110, y);
    g.lineTo(x, y + dy * 110);
    g.closePath();
    g.fill();
  }
  let y = M + 40;
  if (nameLine) y = nameDate(g, y);
  const bh = 120;
  const bx = M + 130;
  const bw2 = W - 2 * M - 260;
  const tail = (x, dir) => {
    g.fillStyle = bw ? "#888" : shade(c1, 0.7);
    g.beginPath();
    g.moveTo(x, y + 26);
    g.lineTo(x + dir * 120, y + 26);
    g.lineTo(x + dir * 85, y + 26 + bh / 2);
    g.lineTo(x + dir * 120, y + 26 + bh);
    g.lineTo(x, y + 26 + bh);
    g.closePath();
    g.fill();
  };
  tail(bx + 20, -1);
  tail(bx + bw2 - 20, 1);
  g.fillStyle = bw ? "#fff" : c1;
  g.fillRect(bx, y, bw2, bh);
  if (bw) {
    g.lineWidth = 4;
    g.strokeStyle = "#333";
    g.strokeRect(bx, y, bw2, bh);
  }
  textBlock(g, page.title, bx + 30, y + 28, bw2 - 60, { size: 62, min: 32, maxLines: 1, color: bw ? INK : onColor(c1), align: "center", title: true });
  y += bh + 60;
  y = instructionsBlock(g, page, y);
  pageNumber(g, page);
  return y;
}

const FRAMES = { classic: frameClassic, bubbly: frameBubbly, notebook: frameNotebook, dots: frameDots, modern: frameModern, ribbon: frameRibbon };
function frame(g, page, ctx, opts = {}) {
  return (FRAMES[ctx.style] || frameClassic)(g, page, ctx, opts);
}

const bodyBox = (top) => ({ x: M + 50, y: top, w: W - 2 * M - 100, h: H - M - 90 - top });

// ---------- puzzles shared by pages and the answer key ----------

export function puzzleFor(page) {
  const seed = page.seed || page.n * 7919;
  if (page.layout === "word_search") return wordSearch(page.words || page.items || [], seed, { size: page.gridSize, diagonal: page.diagonal !== false });
  if (page.layout === "maze") {
    const size = Math.min(Math.max(Number(page.gridSize) || 12, 6), 24);
    return maze(size, Math.round(size * 1.25), seed);
  }
  if (page.layout === "matching") return { order: matchingOrder((page.pairs || []).length, seed) };
  return null;
}

// ---------- layouts ----------

function drawCover(g, page, ctx) {
  const [c1, c2, c3] = ctx.palette;
  g.fillStyle = c1;
  g.fillRect(0, 0, W, H);
  coverPattern(g, ctx.style);
  g.fillStyle = "#fff";
  rrect(g, 60, 60, W - 120, H - 120, 50);
  g.fill();
  // title: each line in a palette color
  const words = String(page.title || ctx.plan?.product?.title || "").split(/\s+/);
  let size = 128;
  let lines;
  for (;;) {
    font(g, size, { title: true });
    lines = wrap(g, words.join(" "), W - 260);
    if (lines.length <= 3 || size <= 64) break;
    size -= 6;
  }
  let y = 120;
  const strong = (c) => (onColor(c) === INK ? shade(c, 0.62) : c); // light colors get darker so the title stays readable
  const cols = [strong(c1), strong(c2), strong(c3)];
  g.textAlign = "center";
  lines.slice(0, 3).forEach((l, i) => {
    g.fillStyle = cols[i % 3];
    g.fillText(l, W / 2, y);
    y += size * 1.08;
  });
  g.textAlign = "left";
  y += 10;
  if (page.subtitle) {
    font(g, 46, { weight: 800 });
    const tw = Math.min(g.measureText(page.subtitle).width + 120, W - 240);
    g.fillStyle = c2;
    rrect(g, (W - tw) / 2, y, tw, 84, 42);
    g.fill();
    textBlock(g, page.subtitle, (W - tw) / 2 + 40, y + 18, tw - 80, { size: 46, min: 28, maxLines: 1, color: onColor(c2), align: "center", weight: 800 });
    y += 110;
  }
  const bandH = 150;
  const artTop = y + 20;
  const artH = H - 60 - bandH - 40 - artTop;
  if (ctx.art) drawFit(g, ctx.art, 120, artTop, W - 240, artH, 30);
  else {
    for (let i = 0; i < 7; i++) star(g, 250 + i * 155, artTop + artH / 2 + (i % 2 ? -60 : 60), 60, cols[i % 3]);
  }
  g.fillStyle = c3;
  rrect(g, 60, H - 60 - bandH, W - 120, bandH, [0, 0, 50, 50]);
  g.fill();
  textBlock(g, page.band || "", 100, H - 60 - bandH + 45, W - 200, { size: 58, min: 30, maxLines: 1, color: onColor(c3), align: "center", title: true });
}

function coverPattern(g, style) {
  g.fillStyle = "rgba(255,255,255,.13)";
  g.strokeStyle = "rgba(255,255,255,.16)";
  if (style === "dots") {
    for (let y = 30; y < H; y += 90) for (let x = (y / 90) % 2 ? 75 : 30; x < W; x += 90) {
      g.beginPath();
      g.arc(x, y, 16, 0, Math.PI * 2);
      g.fill();
    }
  } else if (style === "modern") {
    g.lineWidth = 40;
    for (let x = -H; x < W; x += 140) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + H, H);
      g.stroke();
    }
  } else if (style === "notebook") {
    g.lineWidth = 4;
    for (let y = 40; y < H; y += 56) {
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(W, y);
      g.stroke();
    }
  } else if (style === "ribbon") {
    for (let i = 0; i < 60; i++) {
      g.save();
      g.translate((i * 337) % W, (i * 571) % H);
      g.rotate(i);
      g.fillRect(-14, -6, 28, 12);
      g.restore();
    }
  } else if (style === "bubbly") {
    for (let i = 0; i < 9; i++) {
      cloudPath(g, ((i * 431) % (W - 200)) - 60, (i * 233) % H, 360, 130);
      g.fill();
    }
  } else {
    for (let i = 0; i < 18; i++) {
      g.beginPath();
      g.arc((i * 263) % W, (i * 389) % H, 40 + (i % 5) * 22, 0, Math.PI * 2);
      g.fill();
    }
  }
}

function drawFit(g, img, x, y, w, h, radius = 0) {
  const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  g.save();
  if (radius) {
    rrect(g, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh, radius);
    g.clip();
  }
  g.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  g.restore();
}

function drawDirections(g, page, ctx) {
  const top = frame(g, page, ctx, { nameLine: false });
  const b = bodyBox(top);
  let y = b.y;
  const sections = [
    ["Steps", page.items || []],
    ["Materials", page.materials || []],
    ["Tips", page.tips || []],
  ].filter(([, list]) => list.length);
  for (const [label, list] of sections) {
    font(g, 44, { title: true });
    g.fillStyle = ctx.palette[1];
    g.fillText(label, b.x, y);
    y += 64;
    list.forEach((item, i) => {
      g.fillStyle = ctx.palette[0];
      g.beginPath();
      g.arc(b.x + 26, y + 22, 24, 0, Math.PI * 2);
      g.fill();
      font(g, 28, { weight: 800 });
      g.fillStyle = "#fff";
      g.textAlign = "center";
      g.fillText(label === "Steps" ? String(i + 1) : "•", b.x + 26, y + 8);
      g.textAlign = "left";
      y = textBlock(g, item, b.x + 70, y, b.w - 70, { size: 40, min: 26, maxLines: 3 }) + 22;
    });
    y += 20;
  }
}

function drawWordSearch(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top);
  const pz = puzzleFor(page);
  const bankRows = Math.ceil(pz.words.length / 3);
  const bankH = bankRows * 58 + 40;
  const cell = Math.floor(Math.min(b.w - 40, b.h - bankH - 40) / pz.size);
  const gx = b.x + (b.w - cell * pz.size) / 2;
  const gy = b.y + 10;
  g.lineWidth = 4;
  g.strokeStyle = bw ? "#333" : ctx.palette[0];
  rrect(g, gx - 14, gy - 14, cell * pz.size + 28, cell * pz.size + 28, 20);
  g.stroke();
  font(g, Math.floor(cell * 0.6), { weight: 800 });
  g.fillStyle = INK;
  g.textAlign = "center";
  g._fixed = true; // puzzle letters stay in the picture: editing them would break the answer key
  for (let r = 0; r < pz.size; r++) for (let c = 0; c < pz.size; c++) g.fillText(pz.grid[r][c], gx + c * cell + cell / 2, gy + r * cell + cell * 0.18);
  g._fixed = false;
  g.textAlign = "left";
  let y = gy + cell * pz.size + 50;
  const colW = b.w / 3;
  pz.words.forEach((w, i) => {
    const x = b.x + (i % 3) * colW;
    const yy = y + Math.floor(i / 3) * 58;
    g.lineWidth = 3;
    g.strokeStyle = SOFT;
    rrect(g, x + 10, yy + 6, 28, 28, 6);
    g.stroke();
    font(g, 34, { weight: 800 });
    g.fillStyle = INK;
    g.fillText(w, x + 52, yy);
  });
  return pz;
}

function drawMazeGrid(g, pz, x, y, w, h, { color = INK, lw = 6, path = false, pathColor = "#e0457b" } = {}) {
  const cs = Math.min(w / pz.cols, h / pz.rows);
  const ox = x + (w - cs * pz.cols) / 2;
  const oy = y + (h - cs * pz.rows) / 2;
  if (path) {
    g.strokeStyle = pathColor;
    g.lineWidth = Math.max(3, cs * 0.3);
    g.lineCap = "round";
    g.lineJoin = "round";
    g.beginPath();
    pz.path.forEach(([r, c], i) => (i ? g.lineTo : g.moveTo).call(g, ox + c * cs + cs / 2, oy + r * cs + cs / 2));
    g.stroke();
  }
  g.strokeStyle = color;
  g.lineWidth = lw;
  g.lineCap = "round";
  g.beginPath();
  for (let r = 0; r < pz.rows; r++)
    for (let c = 0; c < pz.cols; c++) {
      const cell = pz.cells[r][c];
      const X = ox + c * cs;
      const Y = oy + r * cs;
      if (cell.n && !(r === 0 && c === 0)) {
        g.moveTo(X, Y);
        g.lineTo(X + cs, Y);
      }
      if (cell.w) {
        g.moveTo(X, Y);
        g.lineTo(X, Y + cs);
      }
      if (r === pz.rows - 1 && cell.s && !(c === pz.cols - 1)) {
        g.moveTo(X, Y + cs);
        g.lineTo(X + cs, Y + cs);
      }
      if (c === pz.cols - 1 && cell.e) {
        g.moveTo(X + cs, Y);
        g.lineTo(X + cs, Y + cs);
      }
    }
  g.stroke();
  return { ox, oy, cs };
}

function drawMaze(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 60);
  const pz = puzzleFor(page);
  const { ox, oy, cs } = drawMazeGrid(g, pz, b.x, b.y, b.w, b.h - 60);
  font(g, 34, { weight: 800 });
  g.fillStyle = bw ? INK : ctx.palette[2];
  g.fillText("START ↓", ox, oy - 50);
  g.fillStyle = bw ? INK : ctx.palette[1];
  g.textAlign = "right";
  g.fillText("FINISH ↓", ox + cs * pz.cols, oy + cs * pz.rows + 12);
  g.textAlign = "left";
  return pz;
}

function drawMatching(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  const pairs = (page.pairs || []).slice(0, 10);
  const { order } = puzzleFor({ ...page, pairs });
  const rowH = Math.min(230, b.h / Math.max(pairs.length, 1));
  const boxW = b.w * 0.36;
  const letters = "ABCDEFGHIJ";
  pairs.forEach((_, i) => {
    const y = b.y + i * rowH;
    const left = pairs[i][0];
    const right = pairs[order[i]][1];
    for (const [x, text, label, dotX] of [[b.x, left, `${i + 1}.`, b.x + boxW + 30], [b.x + b.w - boxW, right, `${letters[i]}.`, b.x + b.w - boxW - 30]]) {
      g.fillStyle = bw ? "#fff" : i % 2 ? "#f6f4ff" : "#fff7f0";
      rrect(g, x, y + 10, boxW, rowH - 30, 24);
      g.fill();
      g.lineWidth = 3;
      g.strokeStyle = bw ? "#333" : ctx.palette[i % 2 ? 0 : 1];
      g.stroke();
      font(g, 30, { weight: 800 });
      g.fillStyle = SOFT;
      g.fillText(label, x + 20, y + 24);
      textBlock(g, text, x + 70, y + 24, boxW - 90, { size: 40, min: 24, maxLines: 3 });
      g.fillStyle = INK;
      g.beginPath();
      g.arc(dotX, y + rowH / 2 - 10, 12, 0, Math.PI * 2);
      g.fill();
    }
  });
  return { order };
}

function drawQuestions(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  const qs = (page.questions || []).slice(0, 10);
  const each = b.h / Math.max(qs.length, 1);
  qs.forEach((q, i) => {
    let y = b.y + i * each;
    g.fillStyle = bw ? "#333" : ctx.palette[i % 3];
    g.beginPath();
    g.arc(b.x + 26, y + 24, 26, 0, Math.PI * 2);
    g.fill();
    font(g, 28, { weight: 800 });
    g.fillStyle = "#fff";
    g.textAlign = "center";
    g.fillText(String(i + 1), b.x + 26, y + 10);
    g.textAlign = "left";
    y = textBlock(g, q.q, b.x + 72, y, b.w - 72, { size: 34, min: 24, maxLines: 2 }) + 12;
    if (q.choices?.length) {
      const cw = (b.w - 72) / Math.min(q.choices.length, 4);
      q.choices.slice(0, 4).forEach((ch, j) => {
        g.lineWidth = 3;
        g.strokeStyle = SOFT;
        g.beginPath();
        g.arc(b.x + 92 + j * cw, y + 18, 14, 0, Math.PI * 2);
        g.stroke();
        textBlock(g, ch, b.x + 116 + j * cw, y, cw - 60, { size: 30, min: 20, maxLines: 1 });
      });
    } else {
      const lines = Math.max(1, Math.min(3, Math.floor((each - (y - (b.y + i * each)) - 20) / 56)));
      g.strokeStyle = "#c9c6d6";
      g.lineWidth = 3;
      for (let k = 0; k < lines; k++) {
        g.beginPath();
        g.moveTo(b.x + 72, y + 46 + k * 56);
        g.lineTo(b.x + b.w, y + 46 + k * 56);
        g.stroke();
      }
    }
  });
}

function drawWriting(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  let y = b.y;
  if (page.items?.length) {
    g.fillStyle = bw ? "#f3f3f3" : "#f6f4ff";
    rrect(g, b.x, y, b.w, 60 + page.items.length * 46, 24);
    g.fill();
    page.items.slice(0, 5).forEach((it, i) => textBlock(g, `• ${it}`, b.x + 30, y + 30 + i * 46, b.w - 60, { size: 30, min: 22, maxLines: 1 }));
    y += 90 + page.items.length * 46;
  }
  const primary = page.primaryLines === true;
  const gap = primary ? 120 : 76;
  for (let ly = y + gap; ly < b.y + b.h; ly += gap) {
    g.strokeStyle = "#9a97ad";
    g.lineWidth = 3;
    g.setLineDash([]);
    g.beginPath();
    g.moveTo(b.x, ly);
    g.lineTo(b.x + b.w, ly);
    g.stroke();
    if (primary) {
      g.setLineDash([14, 12]);
      g.strokeStyle = "#c9c6d6";
      g.beginPath();
      g.moveTo(b.x, ly - gap / 2.6);
      g.lineTo(b.x + b.w, ly - gap / 2.6);
      g.stroke();
      g.setLineDash([]);
    }
  }
}

function drawCards(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  const items = (page.items || []).slice(0, 12);
  const cols = items.length > 6 ? 3 : 2;
  const rows = Math.ceil(items.length / cols) || 1;
  const cw = (b.w - (cols - 1) * 30) / cols;
  const ch = (b.h - (rows - 1) * 30) / rows;
  items.forEach((it, i) => {
    const x = b.x + (i % cols) * (cw + 30);
    const y = b.y + Math.floor(i / cols) * (ch + 30);
    const col = bw ? "#555" : ctx.palette[i % 3];
    g.fillStyle = "#fff";
    rrect(g, x, y, cw, ch, 26);
    g.fill();
    g.lineWidth = 4;
    g.strokeStyle = col;
    g.stroke();
    g.fillStyle = col;
    rrect(g, x, y, cw, 64, [26, 26, 0, 0]);
    g.fill();
    font(g, 32, { title: true });
    g.fillStyle = "#fff";
    g.fillText(String(i + 1), x + 24, y + 14);
    textBlock(g, it, x + 24, y + 84, cw - 48, { size: 32, min: 20, maxLines: Math.max(2, Math.floor((ch - 100) / 42)) });
  });
}

function drawSort(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  const cats = (page.categories || []).slice(0, 3);
  const items = (page.sortItems || []).slice(0, 12);
  const n = Math.max(cats.length, 1);
  const colsH = b.h * 0.5;
  const cw = (b.w - (n - 1) * 24) / n;
  cats.forEach((cat, i) => {
    const x = b.x + i * (cw + 24);
    const col = bw ? "#555" : ctx.palette[i % 3];
    g.fillStyle = col;
    rrect(g, x, b.y, cw, 84, [24, 24, 0, 0]);
    g.fill();
    textBlock(g, cat, x + 16, b.y + 18, cw - 32, { size: 44, min: 24, maxLines: 1, color: bw ? "#fff" : onColor(col), align: "center", title: true });
    g.lineWidth = 5;
    g.strokeStyle = col;
    rrect(g, x, b.y + 84, cw, colsH - 84, [0, 0, 24, 24]);
    g.stroke();
  });
  const cutY = b.y + colsH + 40;
  g.setLineDash([18, 12]);
  g.lineWidth = 3;
  g.strokeStyle = "#9a97ad";
  g.beginPath();
  g.moveTo(b.x, cutY);
  g.lineTo(b.x + b.w, cutY);
  g.stroke();
  g.setLineDash([]);
  font(g, 26, { weight: 800 });
  g.fillStyle = "#fff";
  g.fillRect(b.x + 20, cutY - 18, 210, 36);
  g.fillStyle = SOFT;
  g.fillText("Cut and sort", b.x + 30, cutY - 14);
  const order = items.length > 1 ? matchingOrder(items.length, page.seed || page.n) : [0];
  const per = items.length > 8 ? 4 : 3;
  const rows = Math.ceil(items.length / per) || 1;
  const gy = cutY + 40;
  const ch = Math.min(170, (b.y + b.h - gy - (rows - 1) * 20) / rows);
  const cardW = (b.w - (per - 1) * 20) / per;
  items.forEach((_, k) => {
    const it = items[order[k]] || items[k];
    const x = b.x + (k % per) * (cardW + 20);
    const y = gy + Math.floor(k / per) * (ch + 20);
    g.setLineDash([10, 8]);
    g.lineWidth = 3;
    g.strokeStyle = "#9a97ad";
    rrect(g, x, y, cardW, ch, 16);
    g.stroke();
    g.setLineDash([]);
    textBlock(g, it.text, x + 16, y + ch / 2 - 22, cardW - 32, { size: 38, min: 22, maxLines: 2, align: "center" });
  });
}

function drawFillBlank(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  const qs = (page.questions || []).slice(0, 8);
  let bank = (page.words || []).filter(Boolean);
  if (!bank.length) {
    const ans = qs.map((q) => q.a).filter(Boolean);
    const order = ans.length > 1 ? matchingOrder(ans.length, page.seed || page.n) : [0];
    bank = ans.map((_, i) => ans[order[i]] ?? ans[i]);
  }
  let y = b.y;
  if (bank.length) {
    const col = bw ? "#555" : ctx.palette[1];
    g.lineWidth = 5;
    g.strokeStyle = col;
    rrect(g, b.x, y, b.w, 150, 26);
    g.stroke();
    g.fillStyle = col;
    rrect(g, b.x + 30, y - 24, 220, 50, 25);
    g.fill();
    textBlock(g, "Word Bank", b.x + 40, y - 16, 200, { size: 30, maxLines: 1, color: bw ? "#fff" : onColor(col), align: "center", weight: 800 });
    textBlock(g, bank.join("      "), b.x + 30, y + 50, b.w - 60, { size: 40, min: 24, maxLines: 2, align: "center", weight: 800 });
    y += 200;
  }
  const each = Math.min(190, (b.y + b.h - y) / Math.max(qs.length, 1));
  qs.forEach((q, i) => {
    const yy = y + 20 + i * each;
    g.fillStyle = bw ? "#333" : ctx.palette[i % 3];
    g.beginPath();
    g.arc(b.x + 26, yy + 24, 26, 0, Math.PI * 2);
    g.fill();
    font(g, 28, { weight: 800 });
    g.fillStyle = "#fff";
    g.textAlign = "center";
    g.fillText(String(i + 1), b.x + 26, yy + 10);
    g.textAlign = "left";
    const text = /_{2,}/.test(q.q) ? q.q.replace(/_{2,}/g, "__________") : `${q.q} __________`;
    textBlock(g, text, b.x + 72, yy + 4, b.w - 72, { size: 38, min: 24, maxLines: 2 });
  });
}

function guides(g, x, y, w, h, bw) {
  g.lineWidth = 3;
  g.strokeStyle = bw ? "#777" : "#8f8ca6";
  g.setLineDash([]);
  for (const k of [0, 1]) {
    g.beginPath();
    g.moveTo(x, y + k * h);
    g.lineTo(x + w, y + k * h);
    g.stroke();
  }
  g.setLineDash([14, 12]);
  g.strokeStyle = "#c9c6d6";
  g.beginPath();
  g.moveTo(x, y + h / 2);
  g.lineTo(x + w, y + h / 2);
  g.stroke();
  g.setLineDash([]);
}

function drawTrace(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  const items = (page.items || []).slice(0, 6);
  const rowH = b.h / Math.max(items.length, 1);
  const lineH = Math.min(150, rowH * 0.36);
  items.forEach((word, i) => {
    const y = b.y + i * rowH + 20;
    guides(g, b.x, y, b.w, lineH, bw);
    let size = Math.floor(lineH * 1.05);
    g.font = `800 ${size}px Nunito, sans-serif`;
    while (g.measureText(word).width > b.w - 40 && size > 30) {
      size -= 4;
      g.font = `800 ${size}px Nunito, sans-serif`;
    }
    g.save();
    g.textBaseline = "alphabetic";
    g._fixed = true; // tracing letters stay part of the page picture
    g.fillStyle = "#ecebf2";
    g.fillText(word, b.x + 20, y + lineH - 4);
    g._fixed = false;
    g.setLineDash([7, 7]);
    g.lineWidth = 4;
    g.strokeStyle = bw ? "#555" : "#6b6880";
    g.strokeText(word, b.x + 20, y + lineH - 4);
    g.restore();
    guides(g, b.x, y + lineH + 40, b.w, lineH, bw);
  });
}

function drawDrawWrite(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  const boxH = b.h * 0.52;
  g.lineWidth = 6;
  g.strokeStyle = bw ? "#555" : ctx.palette[0];
  rrect(g, b.x, b.y, b.w, boxH, 30);
  g.stroke();
  let y = b.y + boxH + 40;
  if (page.items?.length) y = textBlock(g, page.items.slice(0, 3).join("\n"), b.x, y, b.w, { size: 36, min: 24, maxLines: 3, weight: 800 }) + 20;
  const gap = page.primaryLines ? 120 : 80;
  for (let ly = y + gap * 0.8; ly < b.y + b.h; ly += gap) {
    if (page.primaryLines) guides(g, b.x, ly - gap / 2, b.w, gap / 2, bw);
    else {
      g.strokeStyle = "#9a97ad";
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(b.x, ly);
      g.lineTo(b.x + b.w, ly);
      g.stroke();
    }
  }
}

// ---------- fine motor: tracing and cutting paths ----------

// Points of one path from x0 to x1 around the middle line yc.
export function pathPoints(kind, x0, x1, yc, amp) {
  const pts = [];
  const w = x1 - x0;
  if (kind === "zigzag") {
    const n = Math.max(4, Math.round(w / 110));
    for (let i = 0; i <= n; i++) pts.push([x0 + (w * i) / n, yc + (i % 2 ? -amp : amp)]);
  } else if (kind === "steps") {
    const n = Math.max(4, Math.round(w / 120));
    for (let i = 0; i < n; i++) {
      const y = yc + (i % 2 ? -amp : amp) * 0.8;
      pts.push([x0 + (w * i) / n, y], [x0 + (w * (i + 1)) / n, y]);
    }
  } else if (kind === "loops") {
    // prolate cycloid: a line with small loops
    const a = 20;
    const b = Math.min(amp, 46);
    const tMax = (w + b) / a;
    for (let t = 0; t <= tMax; t += 0.08) {
      const x = x0 + a * t - b * Math.sin(t) + b * Math.sin(0);
      if (x > x1) break;
      pts.push([x, yc - b * Math.cos(t) + b * 0.2]);
    }
  } else if (kind === "wave" || kind === "bumps") {
    const period = kind === "wave" ? 220 : 180;
    for (let x = x0; x <= x1; x += 6) {
      const ph = ((x - x0) / period) * Math.PI * 2;
      pts.push([x, kind === "wave" ? yc + Math.sin(ph) * amp : yc + amp * 0.6 - Math.abs(Math.sin(ph / 2)) * amp * 1.4]);
    }
  } else {
    pts.push([x0, yc], [x1, yc]);
  }
  return pts;
}

function strokePts(g, pts) {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}

function scissors(g, x, y, color) {
  g.save();
  g.translate(x, y);
  g.strokeStyle = color;
  g.lineWidth = 6;
  g.lineCap = "round";
  for (const s of [-1, 1]) {
    g.beginPath();
    g.arc(-22, s * 16, 13, 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.moveTo(-10, s * 10);
    g.lineTo(34, -s * 8);
    g.stroke();
  }
  g.restore();
}

function drawPaths(g, page, ctx, bw, cut) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  const paths = (page.paths || []).slice(0, 6);
  const n = Math.max(paths.length, 1);
  const rowH = b.h / n;
  const [c1, c2] = bw ? BW : ctx.palette;
  paths.forEach((kind, i) => {
    const yc = b.y + rowH * i + rowH / 2;
    const amp = Math.min(rowH * 0.28, 70);
    const x0 = b.x + (cut ? 70 : 60);
    const x1 = b.x + b.w - (cut ? 10 : 60);
    const pts = pathPoints(kind, x0, x1, yc, amp);
    if (cut) {
      g.strokeStyle = "#444";
      g.lineWidth = 6;
      g.setLineDash([24, 14]);
      g.lineCap = "butt";
      strokePts(g, pts);
      g.setLineDash([]);
      scissors(g, b.x + 22, pts[0][1], bw ? "#333" : c1);
      if (i < n - 1) {
        g.strokeStyle = "#e4e2ec";
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(b.x, b.y + rowH * (i + 1));
        g.lineTo(b.x + b.w, b.y + rowH * (i + 1));
        g.stroke();
      }
    } else {
      g.strokeStyle = "#ecebf2";
      g.lineWidth = 26;
      g.lineCap = "round";
      g.lineJoin = "round";
      strokePts(g, pts);
      g.strokeStyle = bw ? "#555" : "#8f8ca6";
      g.lineWidth = 6;
      g.setLineDash([4, 14]);
      strokePts(g, pts);
      g.setLineDash([]);
      const [sx, sy] = pts[0];
      const [ex, ey] = pts[pts.length - 1];
      g.fillStyle = bw ? "#333" : c1;
      g.beginPath();
      g.arc(sx - 34, sy, 20, 0, Math.PI * 2);
      g.fill();
      star(g, ex + 36, ey, 28, bw ? "#777" : c2);
    }
  });
}

// ---------- dot to dot ----------

const RAW_SHAPES = {
  star: Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const r = i % 2 ? 0.42 : 1;
    return [Math.cos(a) * r, Math.sin(a) * r];
  }),
  heart: Array.from({ length: 72 }, (_, i) => {
    const t = (i / 72) * Math.PI * 2;
    return [(16 * Math.sin(t) ** 3) / 17, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17];
  }),
  house: [[-0.8, 1], [-0.8, -0.1], [-1, -0.1], [0, -1], [1, -0.1], [0.8, -0.1], [0.8, 1]],
  fish: [[1, 0], [0.6, -0.45], [0, -0.6], [-0.5, -0.4], [-0.8, -0.05], [-1, -0.5], [-1, 0.5], [-0.8, 0.05], [-0.5, 0.4], [0, 0.6], [0.6, 0.45]],
  tree: [[0, -1], [0.45, -0.45], [0.25, -0.45], [0.65, 0.1], [0.4, 0.1], [0.85, 0.65], [0.15, 0.65], [0.15, 1], [-0.15, 1], [-0.15, 0.65], [-0.85, 0.65], [-0.4, 0.1], [-0.65, 0.1], [-0.25, -0.45], [-0.45, -0.45]],
  rocket: [[0, -1], [0.3, -0.55], [0.3, 0.45], [0.6, 0.85], [0.3, 0.75], [0.15, 1], [-0.15, 1], [-0.3, 0.75], [-0.6, 0.85], [-0.3, 0.45], [-0.3, -0.55]],
  sailboat: [[-0.9, 0.45], [-0.05, 0.45], [-0.05, -1], [0.7, 0.3], [0.05, 0.3], [0.05, 0.45], [0.9, 0.45], [0.6, 0.9], [-0.6, 0.9]],
  moon: [
    ...Array.from({ length: 24 }, (_, i) => {
      const a = (Math.PI * 0.35) + (i / 23) * Math.PI * 1.3;
      return [Math.cos(a), Math.sin(a)];
    }),
    ...Array.from({ length: 18 }, (_, i) => {
      const a = (Math.PI * 1.55) - (i / 17) * Math.PI * 1.1;
      return [0.42 + Math.cos(a) * 0.78, Math.sin(a) * 0.86];
    }),
  ],
};
export const DOT_SHAPES = Object.keys(RAW_SHAPES);

// n points along the outline: every corner kept, extra points on the longest edges.
export function dotPoints(shape, n) {
  const poly = RAW_SHAPES[shape] || RAW_SHAPES.star;
  const edges = poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length];
    return { p, q, len: Math.hypot(q[0] - p[0], q[1] - p[1]) };
  });
  if (poly.length >= n) {
    // too many corners (round shapes): sample evenly along the outline
    const total = edges.reduce((t, e) => t + e.len, 0);
    const out = [];
    let ei = 0;
    let acc = 0;
    for (let k = 0; k < n; k++) {
      const d = (total * k) / n;
      while (acc + edges[ei].len < d) acc += edges[ei++].len;
      const f = (d - acc) / edges[ei].len;
      out.push([edges[ei].p[0] + (edges[ei].q[0] - edges[ei].p[0]) * f, edges[ei].p[1] + (edges[ei].q[1] - edges[ei].p[1]) * f]);
    }
    return out;
  }
  const extra = edges.map(() => 0);
  for (let k = 0; k < n - poly.length; k++) {
    let best = 0;
    edges.forEach((e, i) => {
      if (e.len / (extra[i] + 1) > edges[best].len / (extra[best] + 1)) best = i;
    });
    extra[best]++;
  }
  const out = [];
  edges.forEach((e, i) => {
    for (let k = 0; k <= extra[i]; k++) {
      const f = k / (extra[i] + 1);
      out.push([e.p[0] + (e.q[0] - e.p[0]) * f, e.p[1] + (e.q[1] - e.p[1]) * f]);
    }
  });
  return out;
}

function drawDots(g, pts, cx, cy, r, { numbers = true, line = false, color = INK, size = 30 } = {}) {
  const P = pts.map(([x, y]) => [cx + x * r, cy + y * r]);
  if (line) {
    g.strokeStyle = color;
    g.lineWidth = Math.max(3, r / 90);
    g.lineJoin = "round";
    g.beginPath();
    P.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
  }
  P.forEach(([x, y], i) => {
    g.fillStyle = i === 0 ? "#e0457b" : INK;
    g.beginPath();
    g.arc(x, y, i === 0 ? size * 0.42 : size * 0.3, 0, Math.PI * 2);
    g.fill();
    if (numbers) {
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.hypot(dx, dy) || 1;
      font(g, size, { weight: 800 });
      g.fillStyle = SOFT;
      g.textAlign = "center";
      g.fillText(String(i + 1), x + (dx / d) * size * 1.05, y + (dy / d) * size * 1.05 - size / 2);
      g.textAlign = "left";
    }
  });
}

function drawDotToDot(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 20);
  const pts = dotPoints(page.shape, page.dots || 20);
  const r = Math.min(b.w, b.h) / 2 - 70;
  g._fixed = true; // dot numbers are part of the puzzle
  drawDots(g, pts, b.x + b.w / 2, b.y + b.h / 2, r, { size: 34 });
  g._fixed = false;
}

// ---------- count and write ----------

function countShape(g, shape, x, y, s, fill, outline) {
  g.beginPath();
  if (shape === "star") {
    for (let i = 0; i < 10; i++) {
      const a = (Math.PI / 5) * i - Math.PI / 2;
      const rr = i % 2 ? s * 0.45 : s;
      g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    g.closePath();
  } else if (shape === "heart") {
    g.moveTo(x, y + s * 0.9);
    g.bezierCurveTo(x - s * 1.3, y, x - s * 0.6, y - s * 1.1, x, y - s * 0.35);
    g.bezierCurveTo(x + s * 0.6, y - s * 1.1, x + s * 1.3, y, x, y + s * 0.9);
  } else if (shape === "square") g.rect(x - s * 0.8, y - s * 0.8, s * 1.6, s * 1.6);
  else if (shape === "triangle") {
    g.moveTo(x, y - s);
    g.lineTo(x + s, y + s * 0.8);
    g.lineTo(x - s, y + s * 0.8);
    g.closePath();
  } else if (shape === "diamond") {
    g.moveTo(x, y - s);
    g.lineTo(x + s * 0.75, y);
    g.lineTo(x, y + s);
    g.lineTo(x - s * 0.75, y);
    g.closePath();
  } else if (shape === "flower") {
    for (let i = 0; i < 5; i++) {
      const a = (Math.PI * 2 * i) / 5;
      g.moveTo(x + Math.cos(a) * s * 0.55 + s * 0.42, y + Math.sin(a) * s * 0.55);
      g.arc(x + Math.cos(a) * s * 0.55, y + Math.sin(a) * s * 0.55, s * 0.42, 0, Math.PI * 2);
    }
  } else g.arc(x, y, s * 0.85, 0, Math.PI * 2);
  if (fill) {
    g.fillStyle = fill;
    g.fill();
  }
  g.lineWidth = 4;
  g.strokeStyle = outline;
  g.stroke();
  if (shape === "flower") {
    g.beginPath();
    g.arc(x, y, s * 0.3, 0, Math.PI * 2);
    g.fillStyle = fill ? "#ffd34d" : "#fff";
    g.fill();
    g.stroke();
  }
}

function drawCountObjects(g, page, ctx, bw) {
  const top = frame(g, page, ctx, { bw });
  const b = bodyBox(top + 10);
  const rows = (page.rows || []).slice(0, 6);
  const rh = b.h / Math.max(rows.length, 1);
  const boxW = b.w - 230;
  rows.forEach((row, i) => {
    const y = b.y + i * rh;
    const col = bw ? null : ctx.palette[i % 3];
    g.lineWidth = 3;
    g.strokeStyle = bw ? "#999" : tint(ctx.palette[i % 3], 0.2);
    rrect(g, b.x, y + 10, boxW, rh - 30, 22);
    g.stroke();
    const per = row.count > 10 ? Math.ceil(row.count / 2) : row.count;
    const lines = row.count > 10 ? 2 : 1;
    const s = Math.min((boxW - 40) / per / 2.6, (rh - 50) / lines / 2.6, 44);
    for (let k = 0; k < row.count; k++) {
      const cx = b.x + 30 + s * 1.3 + (k % per) * ((boxW - 60 - s * 2.6) / Math.max(per - 1, 1));
      const cy = y + 10 + (rh - 30) / (lines + 1) * (Math.floor(k / per) + 1);
      countShape(g, row.shape, cx, cy, s, col, bw ? "#333" : shade(col, 0.6));
    }
    g.lineWidth = 5;
    g.strokeStyle = bw ? "#333" : ctx.palette[0];
    rrect(g, b.x + b.w - 190, y + rh / 2 - 70, 170, 120, 20);
    g.stroke();
  });
}

function drawColoring(g, page, ctx) {
  const top = frame(g, page, ctx, { bw: true });
  const b = bodyBox(top);
  if (ctx.art) drawFit(g, ctx.art, b.x, b.y, b.w, b.h);
  else {
    g.setLineDash([16, 14]);
    g.lineWidth = 4;
    g.strokeStyle = "#bbb";
    rrect(g, b.x, b.y, b.w, b.h, 30);
    g.stroke();
    g.setLineDash([]);
  }
}

function drawAnswerKey(g, page, ctx) {
  const top = frame(g, { ...page, title: page.title || "Answer Key" }, ctx, { nameLine: false });
  const b = bodyBox(top);
  const sources = (ctx.keyPages || []).filter((pg) => GRADED.includes(pg.layout));
  if (!sources.length) {
    textBlock(g, page.answerText || "No auto-checked pages in this product.", b.x, b.y, b.w, { size: 32, maxLines: 20 });
    return;
  }
  const cols = sources.length > 2 ? 2 : 1;
  const rows = Math.ceil(sources.length / cols);
  const pw = (b.w - (cols - 1) * 30) / cols;
  const ph = (b.h - (rows - 1) * 30) / rows;
  sources.forEach((pg, i) => {
    const x = b.x + (i % cols) * (pw + 30);
    const y = b.y + Math.floor(i / cols) * (ph + 30);
    g.lineWidth = 3;
    g.strokeStyle = ctx.palette[i % 3];
    rrect(g, x, y, pw, ph, 22);
    g.stroke();
    textBlock(g, `Page ${pg.n} — ${pg.title}`, x + 20, y + 16, pw - 40, { size: 28, min: 20, maxLines: 1, weight: 800 });
    const ix = x + 20;
    const iy = y + 64;
    const iw = pw - 40;
    const ih = ph - 84;
    const pz = puzzleFor(pg);
    if (pg.layout === "word_search") {
      const cs = Math.min(iw, ih) / pz.size;
      const ox = ix + (iw - cs * pz.size) / 2;
      g.strokeStyle = "rgba(224,69,123,.45)";
      g.lineCap = "round";
      g.lineWidth = cs * 0.7;
      for (const p of pz.placements) {
        g.beginPath();
        g.moveTo(ox + p.c * cs + cs / 2, iy + p.r * cs + cs / 2);
        g.lineTo(ox + (p.c + p.dc * (p.word.length - 1)) * cs + cs / 2, iy + (p.r + p.dr * (p.word.length - 1)) * cs + cs / 2);
        g.stroke();
      }
      font(g, Math.floor(cs * 0.6), { weight: 800 });
      g.fillStyle = INK;
      g.textAlign = "center";
      g._fixed = true;
      for (let r = 0; r < pz.size; r++) for (let c = 0; c < pz.size; c++) g.fillText(pz.grid[r][c], ox + c * cs + cs / 2, iy + r * cs + cs * 0.18);
      g._fixed = false;
      g.textAlign = "left";
    } else if (pg.layout === "maze") {
      drawMazeGrid(g, pz, ix, iy, iw, ih, { lw: 2, path: true });
    } else if (pg.layout === "matching") {
      const letters = "ABCDEFGHIJ";
      const lines = (pg.pairs || []).slice(0, 10).map((pair, k) => `${k + 1} → ${letters[pz.order.indexOf(k)]}  (${pair[0]} = ${pair[1]})`);
      textBlock(g, lines.join("\n"), ix, iy, iw, { size: 26, min: 16, maxLines: 12 });
    } else if (pg.layout === "dot_to_dot") {
      const r = Math.min(iw, ih) / 2 - 20;
      g._fixed = true;
      drawDots(g, dotPoints(pg.shape, pg.dots || 20), ix + iw / 2, iy + ih / 2, r, { numbers: false, line: true, color: "#e0457b", size: 16 });
      g._fixed = false;
    } else if (pg.layout === "count_objects") {
      const lines = (pg.rows || []).map((r, k) => `${k + 1}. ${r.count} ${r.shape}${r.count === 1 ? "" : "s"}`);
      textBlock(g, lines.join("\n"), ix, iy, iw, { size: 26, min: 16, maxLines: 12 });
    } else if (pg.layout === "sort") {
      const lines = (pg.categories || []).map((cat) => `${cat}: ${(pg.sortItems || []).filter((it) => it.cat === cat).map((it) => it.text).join(", ") || "—"}`);
      textBlock(g, lines.join("\n"), ix, iy, iw, { size: 26, min: 16, maxLines: 12 });
    } else {
      const lines = (pg.questions || []).map((q, k) => `${k + 1}. ${q.a || "—"}`);
      textBlock(g, lines.join("\n"), ix, iy, iw, { size: 26, min: 16, maxLines: 12 });
    }
  });
}

// Draws one page. ctx = { palette, plan, art (HTMLImageElement|null), keyPages, printStyle }
export function renderPage(page, ctx) {
  const { c } = drawAll(page, ctx);
  return c.toDataURL("image/png");
}

// Editable version: the page without its text (as a JPEG) plus every text as data,
// so an export can put real, editable text boxes on top of the picture.
export function renderEditable(page, ctx) {
  const texts = [];
  const { c } = drawAll(page, ctx, texts);
  return { bg: c.toDataURL("image/jpeg", 0.9), texts };
}

function drawAll(page, ctx, rec = null) {
  ctx = { ...ctx, style: ctx.style || styleOf(ctx.plan) };
  TITLE = titleFontFor(ctx.style);
  const { c, g } = canvas();
  if (rec) {
    g._rec = rec;
    const fill = g.fillText.bind(g);
    g.fillText = (t, x, y) => {
      if (g._fixed) return fill(t, x, y);
      rec.push({ text: String(t), x, y, w: g.measureText(String(t)).width, size: parseFloat(/(\d+(?:\.\d+)?)px/.exec(g.font)?.[1]) || 30, lh: 1.2, font: g.font, color: g.fillStyle, align: g.textAlign });
    };
  }
  const bw = ctx.printStyle === "bw";
  const draw = {
    cover: () => drawCover(g, page, ctx),
    directions: () => drawDirections(g, page, ctx),
    word_search: () => drawWordSearch(g, page, ctx, bw),
    maze: () => drawMaze(g, page, ctx, bw),
    matching: () => drawMatching(g, page, ctx, bw),
    questions: () => drawQuestions(g, page, ctx, bw),
    writing: () => drawWriting(g, page, ctx, bw),
    cards: () => drawCards(g, page, ctx, bw),
    coloring: () => drawColoring(g, page, ctx),
    sort: () => drawSort(g, page, ctx, bw),
    fill_blank: () => drawFillBlank(g, page, ctx, bw),
    trace: () => drawTrace(g, page, ctx, bw),
    draw_write: () => drawDrawWrite(g, page, ctx, bw),
    trace_lines: () => drawPaths(g, page, ctx, bw, false),
    cut_lines: () => drawPaths(g, page, ctx, bw, true),
    dot_to_dot: () => drawDotToDot(g, page, ctx, bw),
    count_objects: () => drawCountObjects(g, page, ctx, bw),
    answer_key: () => drawAnswerKey(g, page, ctx),
  }[page.layout] || (() => drawCards(g, page, ctx, bw));
  draw();
  return { c, g };
}
