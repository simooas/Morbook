// IndexedDB storage for products and page images, plus small settings in localStorage.

const DB_NAME = "morbook";
let dbp = null;

function db() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains("products")) d.createObjectStore("products", { keyPath: "id" });
      if (!d.objectStoreNames.contains("images")) d.createObjectStore("images");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r) r.onsuccess = () => (result = r.result);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const store = {
  allProducts: () => tx("products", "readonly", (s) => s.getAll()),
  saveProduct: (p) => tx("products", "readwrite", (s) => s.put(JSON.parse(JSON.stringify(p)))),
  deleteProduct: (id) => tx("products", "readwrite", (s) => s.delete(id)),
  getImage: (key) => tx("images", "readonly", (s) => s.get(key)),
  putImage: (key, dataUrl) => tx("images", "readwrite", (s) => s.put(dataUrl, key)),
  deleteImage: (key) => tx("images", "readwrite", (s) => s.delete(key)),
};

const DEFAULTS = {
  password: "", pageCount: 16, quality: "medium", concurrency: 2, focus: "", autoExport: true, dark: false,
  productType: "Auto", printStyle: "color", coverHigh: true, batch: false, autoDownload: true, reviewBlueprint: true, deskPhoto: true,
  ai: { text: { provider: "auto", model: "" }, image: { provider: "auto", model: "" }, remember: false },
};

export function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem("morbook.settings") || "{}");
    return { ...DEFAULTS, ...saved, ai: { ...DEFAULTS.ai, ...(saved.ai || {}) } };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem("morbook.settings", JSON.stringify(s));
  } catch {
    /* storage not available: settings stay for this visit only */
  }
}

// API keys: kept in memory; saved on this device only if the user ticks "Remember".
export function loadKeys() {
  try {
    return JSON.parse(localStorage.getItem("morbook.keys") || "null");
  } catch {
    return null;
  }
}

export function saveKeys(keys, remember) {
  try {
    if (remember) localStorage.setItem("morbook.keys", JSON.stringify(keys));
    else localStorage.removeItem("morbook.keys");
  } catch {
    /* storage not available: keys stay in memory for this visit */
  }
}
