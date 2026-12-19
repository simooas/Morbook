// Real checks on generated pages and exported files (no simulated results).
import { loadImage } from "./exportkit.js";

// Small grayscale sample of an image: used for blank and duplicate checks.
async function sample(src, size = 16) {
  const img = await loadImage(src);
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#fff";
  g.fillRect(0, 0, size, size);
  g.drawImage(img, 0, 0, size, size);
  const d = g.getImageData(0, 0, size, size).data;
  const gray = [];
  for (let i = 0; i < d.length; i += 4) gray.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  return { img, gray };
}

function stdDev(a) {
  const m = a.reduce((s, v) => s + v, 0) / a.length;
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length);
}

// Fingerprint: 32×32 grayscale thumbnail. Line art is mostly white, so bit hashes
// (dHash/aHash) make different pages look alike; mean pixel difference does not.
function meanDiff(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

// Check one page image. Returns { ok, problems: [] , hash }
export async function checkPage(src, want = { w: 1414, h: 2000 }) {
  const problems = [];
  if (!src || !src.startsWith("data:image/")) return { ok: false, problems: ["missing image"], hash: "" };
  let s;
  try {
    s = await sample(src, 32);
  } catch {
    return { ok: false, problems: ["corrupted image"], hash: "" };
  }
  const { img, gray } = s;
  const ratio = img.naturalHeight / img.naturalWidth;
  if (want && (img.naturalWidth !== want.w || img.naturalHeight !== want.h))
    problems.push(`wrong size ${img.naturalWidth}×${img.naturalHeight} (expected ${want.w}×${want.h})`);
  else if (!want && (ratio < 1.25 || ratio > 1.6)) problems.push(`not a portrait page (${img.naturalWidth}×${img.naturalHeight})`);
  if (stdDev(gray) < 4) problems.push("looks blank");
  return { ok: problems.length === 0, problems, hash: gray.map((v) => Math.round(v)), w: img.naturalWidth, h: img.naturalHeight };
}

// Identical or near-identical page images (mean difference under threshold, 0–255 scale).
export function findDuplicates(hashes, threshold = 1.5) {
  const dups = [];
  const keys = Object.keys(hashes);
  for (let i = 0; i < keys.length; i++)
    for (let j = i + 1; j < keys.length; j++) {
      const a = hashes[keys[i]];
      const b = hashes[keys[j]];
      if (a && b && a.length === b.length && meanDiff(a, b) < threshold) dups.push([Number(keys[i]), Number(keys[j])]);
    }
  return dups;
}

export async function checkPdf(blob) {
  if (!blob || blob.size < 1000) return { ok: false, problem: "PDF is empty" };
  const head = await blob.slice(0, 5).text();
  const tail = await blob.slice(Math.max(0, blob.size - 1024)).text();
  if (head !== "%PDF-") return { ok: false, problem: "PDF header missing" };
  if (!tail.includes("%%EOF")) return { ok: false, problem: "PDF is truncated" };
  return { ok: true, size: blob.size };
}

export async function checkZip(blob, expectedFiles) {
  try {
    const z = await JSZip.loadAsync(blob);
    const names = Object.keys(z.files).filter((n) => !z.files[n].dir);
    const missing = expectedFiles.filter((f) => !names.includes(f));
    return { ok: missing.length === 0, files: names.length, missing };
  } catch (e) {
    return { ok: false, problem: `ZIP does not open: ${e.message}` };
  }
}
