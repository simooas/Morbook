// Pure helpers shared by the browser app and the tests.

// Turn a TPT product URL slug into a readable title.
export function titleFromLink(link) {
  try {
    const u = new URL(link);
    const slug = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "");
    return slug
      .replace(/-\d+$/, "")
      .replace(/-/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  } catch {
    return "";
  }
}

// One product per line. Accepted shapes:
//   Title | https://...      Title<TAB>https://...      Title https://...
//   https://...  (title taken from the URL)                Title only
export function parseBulk(text) {
  const out = [];
  const seen = new Set();
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/https?:\/\/\S+/i);
    const link = m ? m[0].replace(/[),.;]+$/, "") : "";
    let rest = m ? line.replace(m[0], "") : line;
    // optional page count after the link: "Title | https://... | 24"
    let pages = 0;
    const pm = m && rest.match(/\|\s*(\d{1,2})\s*$/);
    if (pm) {
      pages = Number(pm[1]);
      rest = rest.replace(/\|\s*\d{1,2}\s*$/, "");
    }
    let title = rest
      .replace(/[|\t;]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^[-–:,]+|[-–:,]+$/g, "")
      .trim();
    if (!title && link) title = titleFromLink(link);
    if (!title && !link) continue;
    const key = (link || title).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(pages ? { title, link, pages } : { title, link });
  }
  return out;
}

export function isHex(c) {
  return typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c.trim());
}

export function paletteOf(plan) {
  const fallback = ["#4a3aa7", "#eb6834", "#1baf7a"];
  const list = (plan?.product?.palette || []).map((p) => p && p.hex).filter(isHex);
  return [0, 1, 2].map((i) => list[i] || fallback[i]);
}

export function fileSafe(name) {
  return (
    String(name || "product")
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N} ._-]/gu, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80) || "product"
  );
}

// Fit a w×h image inside a box, keeping proportions, centered.
export function fitBox(w, h, boxX, boxY, boxW, boxH) {
  const s = Math.min(boxW / w, boxH / h);
  const dw = w * s;
  const dh = h * s;
  return { x: boxX + (boxW - dw) / 2, y: boxY + (boxH - dh) / 2, w: dw, h: dh };
}

export function progressOf(p) {
  const pages = p?.plan?.pages || [];
  if (!pages.length) return 0;
  const done = pages.filter((pg) => p.pageStatus?.[pg.n] === "done").length;
  return Math.round((done / pages.length) * 100);
}

// ---------- CSV / sheet import ----------

// RFC-4180-ish CSV parser (quotes, escaped quotes, commas or semicolons, CRLF).
export function parseCSV(text) {
  const src = String(text || "").replace(/^﻿/, "");
  const firstLine = src.split(/\r?\n/)[0] || "";
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows = [];
  let row = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => String(c).trim()));
}

const HEADERS = {
  title: /^(product\s*)?title$|^name$|^product$/i,
  link: /url|link/i,
  grade: /grade/i,
  type: /type/i,
  pages: /pages?|page count/i,
};

// Rows (first row = headers, or no headers: title, url, grade, type) -> products
export function rowsToProducts(rows) {
  if (!rows.length) return [];
  const head = rows[0].map((c) => String(c).trim());
  const hasHeader = head.some((c) => HEADERS.title.test(c) || HEADERS.link.test(c));
  const idx = { title: 0, link: 1, grade: 2, type: 3, pages: 4 };
  if (hasHeader) {
    for (const k of Object.keys(idx)) {
      const i = head.findIndex((c) => HEADERS[k].test(c));
      idx[k] = i;
    }
  }
  const out = [];
  for (const r of hasHeader ? rows.slice(1) : rows) {
    const get = (k) => (idx[k] >= 0 ? String(r[idx[k]] ?? "").trim() : "");
    const link = get("link");
    let title = get("title");
    if (!title && link) title = titleFromLink(link);
    if (!title && !link) continue;
    const n = parseInt(get("pages"), 10);
    const item = { title, link, grade: get("grade"), type: get("type") };
    if (n >= 6 && n <= 40) item.pages = n;
    out.push(item);
  }
  return out;
}

export function isTPTProductUrl(link) {
  try {
    const u = new URL(link);
    return u.protocol === "https:" && /(^|\.)teacherspayteachers\.com$/i.test(u.hostname) && /\/Product\//i.test(u.pathname);
  } catch {
    return false;
  }
}

// Validate a batch against itself and against existing products.
export function validateBatch(items, existing = []) {
  const known = new Set(existing.map((p) => (p.link || p.title).toLowerCase()));
  const ok = [];
  const rejected = [];
  for (const it of items) {
    const key = (it.link || it.title).toLowerCase();
    if (!it.link) rejected.push({ ...it, reason: "missing TPT URL" });
    else if (!isTPTProductUrl(it.link)) rejected.push({ ...it, reason: "not a TPT product URL" });
    else if (known.has(key)) rejected.push({ ...it, reason: "duplicate" });
    else {
      known.add(key);
      ok.push(it);
    }
  }
  return { ok, rejected };
}

export function estimateCost(p, rates) {
  if (typeof p?.usage?.cost === "number") return (p?.usage?.plans || 0) * (rates?.plan ?? 0) + p.usage.cost;
  const n = p?.usage?.images || 0;
  const per = rates?.image?.[p?.quality || "medium"] ?? 0;
  return (p?.usage?.plans || 0) * (rates?.plan ?? 0) + n * per;
}

// Up-front estimate for one product: pages at the chosen quality, cover optionally in high.
export function quoteProduct(pages, quality, coverHigh, rates) {
  const per = rates.image[quality] ?? rates.image.medium;
  const cover = coverHigh ? rates.image.high : per;
  return rates.plan + cover + Math.max(pages - 1, 0) * per;
}

export const PRODUCT_TYPES = [
  ["TPT Resources", ["Worksheets", "Science Investigation Packet", "Task Cards", "Reading Comprehension", "Math Centers", "SEL Activities", "Interactive Notebook", "Craft & Cut-and-Paste"]],
  ["Coloring & Activity", ["Coloring Books", "Activity Books", "Tracing Books", "Maze Books", "Dot Marker Books", "Scissor Skills Books"]],
  ["Early Learning", ["Alphabet Books", "Number Books", "Preschool Workbooks", "Kindergarten Workbooks", "Handwriting Books"]],
  ["Puzzles & Games", ["Word Search Books", "Puzzle Books", "Sudoku Books", "I Spy Books"]],
  ["Reading", ["Story Books", "Decodable Readers", "Vocabulary Books"]],
];
