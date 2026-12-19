// Shared helpers for the Vercel functions.

// Password is needed only when the request would spend the server's own keys
// (Vercel environment variables). Users who bring their own keys don't need it.
export function checkAuth(req, res, ...cfgs) {
  const usesServerKey = cfgs.some((c) => c && c.fromEnv);
  if (!usesServerKey) return true;
  const pass = process.env.APP_PASSWORD;
  if (!pass) return true;
  if (req.headers["x-app-password"] === pass) return true;
  res.status(401).json({ error: "Wrong or missing app password (needed to use the server's API keys)" });
  return false;
}

export function onlyPost(req, res) {
  if (req.method === "POST") return true;
  res.status(405).json({ error: "Use POST" });
  return false;
}

export function readBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  try {
    return JSON.parse(req.body || "{}");
  } catch {
    return {};
  }
}

export function fail(res, e) {
  const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
  res.status(status).json({ error: e.message || String(e) });
}

// ---- TPT page scraping ----

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

export function decodeEntities(s) {
  return s
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, k) => ENTITIES[k])
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function meta(html, name) {
  const re = new RegExp(
    `<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`,
    "i"
  );
  const m = html.match(re);
  return m ? decodeEntities(m[1] || m[2] || "") : "";
}

export function extractFromHtml(html) {
  const parts = [];
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  if (title) parts.push(`PAGE TITLE: ${decodeEntities(title.trim())}`);
  const ogTitle = meta(html, "og:title");
  if (ogTitle) parts.push(`OG TITLE: ${ogTitle}`);
  const desc = meta(html, "og:description") || meta(html, "description");
  if (desc) parts.push(`META DESCRIPTION: ${desc}`);

  const ld = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)]
    .map((m) => m[1].trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 6000);
  if (ld) parts.push(`STRUCTURED DATA (JSON-LD):\n${ld}`);

  const text = decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
      .replace(/<(br|p|div|li|h[1-6]|tr|section)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
  parts.push(`VISIBLE TEXT:\n${text}`);
  return parts.join("\n\n").slice(0, 16000);
}

// Preview pictures of the product (TPT's own image server only).
const IMG_HOST = /^https:\/\/(ecdn|static\d*)\.teacherspayteachers\.com\//i;
export function extractImages(html, max = 4) {
  const urls = [];
  const og = meta(html, "og:image");
  if (og) urls.push(og);
  for (const m of html.matchAll(/https:\/\/ecdn\.teacherspayteachers\.com\/thumbitem\/[^"'\s)<>\\]+/gi)) urls.push(decodeEntities(m[0]));
  const seen = new Set();
  const out = [];
  for (const u of urls) {
    if (!IMG_HOST.test(u)) continue;
    // the same picture often appears in several sizes: keep one per file name
    const key = u.split("?")[0].replace(/\/(original|large|medium|small|thumb)-/i, "/");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u);
    if (out.length >= max) break;
  }
  return out;
}

export async function fetchImages(urls, { maxBytes = 1500000 } = {}) {
  const out = [];
  for (const u of urls) {
    if (!IMG_HOST.test(u)) continue;
    try {
      const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 Morbook" } });
      if (!r.ok) continue;
      const mime = (r.headers?.get?.("content-type") || "image/jpeg").split(";")[0];
      if (!/^image\/(jpeg|png|webp|gif)$/.test(mime)) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (!buf.length || buf.length > maxBytes) continue;
      out.push({ mime, b64: buf.toString("base64"), url: u });
    } catch {
      /* skip pictures that cannot be read */
    }
  }
  return out;
}

export function isAllowedLink(link) {
  try {
    const u = new URL(link);
    return (
      u.protocol === "https:" &&
      /(^|\.)teacherspayteachers\.com$/i.test(u.hostname)
    );
  } catch {
    return false;
  }
}

export async function scrapeTPT(link) {
  if (!isAllowedLink(link)) return { ok: false, text: "", reason: "Not a teacherspayteachers.com link" };
  try {
    const r = await fetch(link, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "follow",
    });
    if (!r.ok) return { ok: false, text: "", reason: `TPT answered ${r.status}` };
    const html = await r.text();
    return { ok: true, text: extractFromHtml(html), images: extractImages(html) };
  } catch (e) {
    return { ok: false, text: "", reason: e.message };
  }
}
