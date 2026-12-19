// Editable PowerPoint (.pptx) built in the browser with JSZip.
// Each page becomes one portrait slide: the page design is the slide background,
// and every text (titles, instructions, questions, words...) is a real text box.
// Opens in PowerPoint, Google Slides and Keynote.

const PX = 1414; // page width in px (render.js)
const PY = 2000;
const EMU = 5348; // EMU per px: 1414 px = 8.27 in (A4 width)
const PT = (8.27 * 72) / PX; // points per px
const CX = PX * EMU;
const CY = PY * EMU;

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const esc = (s) =>
  String(s)
    // characters XML 1.0 does not allow
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const emu = (px) => Math.round(px * EMU);

export function colorHex(c) {
  const s = String(c || "").trim();
  let m = /^#([0-9a-f]{6})$/i.exec(s);
  if (m) return m[1].toUpperCase();
  m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
  if (m) return (m[1] + m[1] + m[2] + m[2] + m[3] + m[3]).toUpperCase();
  m = /rgba?\(\s*(\d+)\D+(\d+)\D+(\d+)/i.exec(s);
  if (m) return [m[1], m[2], m[3]].map((v) => Math.min(255, Number(v)).toString(16).padStart(2, "0")).join("").toUpperCase();
  if (/^white$/i.test(s)) return "FFFFFF";
  return "24223A";
}

// "800 34px Nunito, sans-serif" or '400 62px "Chewy", Nunito, sans-serif' -> first family and weight.
export function fontOf(font) {
  const f = String(font || "");
  const fam = (/px\s+"?([^",]+)"?/.exec(f) || [])[1] || "Nunito";
  return { face: fam.trim(), bold: Number((/^(\d{3})\s/.exec(f) || [])[1] || 400) >= 700 };
}

const GRP =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

// One text item from render.js -> one text box.
export function textBox(t, id) {
  const size = Math.max(6, Number(t.size) || 30);
  const lines = t.block ? Math.max(1, t.lines || 1) : 1;
  const lh = t.lh || 1.2;
  let x;
  let w;
  if (t.block) {
    x = t.x;
    w = t.w;
  } else {
    w = (Number(t.w) || size) * 1.12 + 12; // room for a slightly wider substitute font
    x = t.align === "center" ? t.x - w / 2 : t.align === "right" || t.align === "end" ? t.x - w : t.x;
  }
  const h = Math.max(lines * size * lh, size * 1.3) + size * 0.25;
  const left = Math.max(0, Math.min(x, PX - 4));
  const width = Math.max(8, Math.min(w, PX - left));
  const top = Math.max(0, Math.min(t.y, PY - 4));
  const height = Math.max(8, Math.min(h, PY - top));
  const { face, bold } = fontOf(t.font);
  const algn = t.align === "center" ? "ctr" : t.align === "right" || t.align === "end" ? "r" : "l";
  const sz = Math.round(size * PT * 100);
  const spc = Math.round(size * lh * PT * 100);
  const rPr = `<a:rPr lang="en-US" sz="${sz}"${bold ? ' b="1"' : ""} dirty="0"><a:solidFill><a:srgbClr val="${colorHex(t.color)}"/></a:solidFill><a:latin typeface="${face}"/><a:cs typeface="${face}"/></a:rPr>`;
  const paras = String(t.text)
    .split("\n")
    .map((line) =>
      line
        ? `<a:p><a:pPr algn="${algn}"><a:lnSpc><a:spcPts val="${spc}"/></a:lnSpc></a:pPr><a:r>${rPr}<a:t>${esc(line)}</a:t></a:r></a:p>`
        : `<a:p><a:pPr algn="${algn}"/><a:endParaRPr lang="en-US" sz="${sz}" dirty="0"/></a:p>`
    )
    .join("");
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(left)}" y="${emu(top)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="${t.block ? "square" : "none"}" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="t">${t.block ? "<a:normAutofit/>" : "<a:noAutofit/>"}</a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}

function slideXml(texts) {
  const shapes = texts.filter((t) => String(t.text).trim()).map((t, i) => textBox(t, i + 2)).join("");
  return `${XML}<p:sld ${NS}><p:cSld><p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="rId2"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GRP}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Morbook"><a:themeElements><a:clrScheme name="Morbook"><a:dk1><a:srgbClr val="24223A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="7B5CD6"/></a:accent1><a:accent2><a:srgbClr val="EB6834"/></a:accent2><a:accent3><a:srgbClr val="3FBF9B"/></a:accent3><a:accent4><a:srgbClr val="F2A541"/></a:accent4><a:accent5><a:srgbClr val="2B7DE0"/></a:accent5><a:accent6><a:srgbClr val="E0457B"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Morbook"><a:majorFont><a:latin typeface="Poetsen One"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Nunito"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const MASTER = `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree>${GRP}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`;

const LAYOUT = `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GRP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

const rels = (list) =>
  `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`)
    .join("")}</Relationships>`;

// slides: [{ bg: dataURL (jpeg or png), texts: [...] }]  ->  Blob (.pptx)
export async function buildPptx(slides, { title = "Morbook product" } = {}) {
  if (!window.JSZip) throw new Error("ZIP library not loaded");
  if (!slides.length) throw new Error("No pages to export");
  const zip = new JSZip();
  const types = [];
  slides.forEach((s, i) => {
    const n = i + 1;
    const ext = /^data:image\/png/.test(s.bg) ? "png" : "jpeg";
    zip.file(`ppt/media/page${n}.${ext}`, s.bg.split(",")[1], { base64: true });
    zip.file(`ppt/slides/slide${n}.xml`, slideXml(s.texts || []));
    zip.file(
      `ppt/slides/_rels/slide${n}.xml.rels`,
      rels([
        ["rId1", `${REL}/slideLayout`, "../slideLayouts/slideLayout1.xml"],
        ["rId2", `${REL}/image`, `../media/page${n}.${ext}`],
      ])
    );
    types.push(`<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
  });
  zip.file(
    "[Content_Types].xml",
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${types.join("")}</Types>`
  );
  zip.file(
    "_rels/.rels",
    rels([
      ["rId1", `${REL}/officeDocument`, "ppt/presentation.xml"],
      ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"],
    ])
  );
  zip.file(
    "docProps/core.xml",
    `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:creator>Morbook</dc:creator></cp:coreProperties>`
  );
  zip.file(
    "ppt/presentation.xml",
    `${XML}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides
      .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`)
      .join("")}</p:sldIdLst><p:sldSz cx="${CX}" cy="${CY}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`
  );
  zip.file(
    "ppt/_rels/presentation.xml.rels",
    rels([
      ["rId1", `${REL}/slideMaster`, "slideMasters/slideMaster1.xml"],
      ["rId2", `${REL}/theme`, "theme/theme1.xml"],
      ...slides.map((_, i) => [`rId${i + 3}`, `${REL}/slide`, `slides/slide${i + 1}.xml`]),
    ])
  );
  zip.file("ppt/slideMasters/slideMaster1.xml", MASTER);
  zip.file(
    "ppt/slideMasters/_rels/slideMaster1.xml.rels",
    rels([
      ["rId1", `${REL}/slideLayout`, "../slideLayouts/slideLayout1.xml"],
      ["rId2", `${REL}/theme`, "../theme/theme1.xml"],
    ])
  );
  zip.file("ppt/slideLayouts/slideLayout1.xml", LAYOUT);
  zip.file("ppt/slideLayouts/_rels/slideLayout1.xml.rels", rels([["rId1", `${REL}/slideMaster`, "../slideMasters/slideMaster1.xml"]]));
  zip.file("ppt/theme/theme1.xml", THEME);
  return zip.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", compression: "DEFLATE" });
}
