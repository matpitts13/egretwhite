// Product-photo cleanup without AI, for photos shot on a light, plain
// backdrop (paper, a sweep, a light box): correct the color cast and
// brightness from the backdrop, turn the backdrop that touches the edges pure
// white with a soft edge, find the product, and lay it out on a marketplace-
// sized canvas. Works on raw RGBA pixels: no DOM, no Electron, so the tests
// run it directly.

/**
 * @typedef {object} Pixels
 * @property {Uint8ClampedArray} data RGBA
 * @property {number} width
 * @property {number} height
 */

/** Output shapes. size 0 = keep the photo's own shape. */
export const PRESETS = {
  square2000: { label: "Square 2000 × 2000 (Etsy, Shopify, TikTok Shop)", w: 2000, h: 2000 },
  square1600: { label: "Square 1600 × 1600 (eBay)", w: 1600, h: 1600 },
  landscape2000: { label: "4:3 landscape 2000 × 1500", w: 2000, h: 1500 },
  portrait1600: { label: "4:5 portrait 1600 × 2000 (Instagram, Poshmark)", w: 1600, h: 2000 },
  original: { label: "Keep the photo's shape (longest side 2000)", w: 0, h: 0 },
};

/** Backdrops darker than this aren't whitened: the photo wasn't shot on a light background. */
export const MIN_BACKDROP_LUMA = 120;

const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * The backdrop's color: the median of a thin band around the photo's edges.
 * @param {Pixels} img
 */
export function backdropColor(img) {
  const { data, width: w, height: h } = img;
  const band = Math.max(1, Math.round(Math.min(w, h) * 0.02));
  const rs = [];
  const gs = [];
  const bs = [];
  const take = (x, y) => {
    const i = (y * w + x) * 4;
    rs.push(data[i]);
    gs.push(data[i + 1]);
    bs.push(data[i + 2]);
  };
  // Sample sparsely on big photos: the median doesn't need every pixel.
  const step = Math.max(1, Math.floor((w + h) / 1500));
  for (let y = 0; y < h; y += step) for (let x = 0; x < band; x += step) take(x, y), take(w - 1 - x, y);
  for (let x = band; x < w - band; x += step) for (let y = 0; y < band; y += step) take(x, y), take(x, h - 1 - y);
  const med = (a) => {
    a.sort((p, q) => p - q);
    return a[a.length >> 1] ?? 255;
  };
  return { r: med(rs), g: med(gs), b: med(bs) };
}

/**
 * Cleans a photo in place.
 * @param {Pixels} img
 * @param {{whiten?: boolean, tolerance?: number, balance?: boolean}} opts
 *   tolerance: how different from the backdrop a pixel may be and still count as backdrop (8–80)
 * @returns {{backdrop: {r:number,g:number,b:number}, dark: boolean, whitened: number, bounds: {x:number,y:number,w:number,h:number}|null}}
 *   whitened: share of the photo turned white (0–1); bounds: the product (null if nothing found)
 */
export function cleanPhoto(img, opts = {}) {
  const { data, width: w, height: h } = img;
  const n = w * h;
  const tol = Math.max(8, Math.min(80, opts.tolerance ?? 30));
  const backdrop = backdropColor(img);
  const dark = luma(backdrop.r, backdrop.g, backdrop.b) < MIN_BACKDROP_LUMA;

  // 1. Color and brightness from the backdrop: scale each channel so the
  //    backdrop comes out a near-white neutral gray, which also lifts the product.
  if (opts.balance !== false && !dark) {
    const target = 248;
    const gain = (c) => Math.max(1, Math.min(2.2, target / Math.max(1, c)));
    const [gr, gg, gb] = [gain(backdrop.r), gain(backdrop.g), gain(backdrop.b)];
    for (let i = 0; i < data.length; i += 4) {
      data[i] = data[i] * gr;
      data[i + 1] = data[i + 1] * gg;
      data[i + 2] = data[i + 2] * gb;
    }
  }
  const bg = backdropColor(img);

  // 2. The backdrop: every pixel close to its color that connects to an edge.
  //    (Connected, so white parts inside the product stay as they are.)
  const isBg = new Uint8Array(n);
  const dist = (p) => {
    const i = p * 4;
    const dr = data[i] - bg.r;
    const dg = data[i + 1] - bg.g;
    const db = data[i + 2] - bg.b;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };
  let whitened = 0;
  if (opts.whiten !== false && !dark) {
    const queue = new Int32Array(n);
    let head = 0;
    let tail = 0;
    const push = (p) => {
      if (!isBg[p] && dist(p) <= tol) {
        isBg[p] = 1;
        queue[tail++] = p;
      }
    };
    for (let x = 0; x < w; x++) push(x), push((h - 1) * w + x);
    for (let y = 0; y < h; y++) push(y * w), push(y * w + w - 1);
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (p >= w) push(p - w);
      if (p < n - w) push(p + w);
    }
    whitened = tail / n;
    // 3. Pure white backdrop, with a soft edge: pixels next to the backdrop
    //    that are nearly backdrop-colored are blended toward white.
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      if (isBg[p]) {
        data[i] = data[i + 1] = data[i + 2] = 255;
        continue;
      }
      const x = p % w;
      const touches = (x > 0 && isBg[p - 1]) || (x < w - 1 && isBg[p + 1]) || (p >= w && isBg[p - w]) || (p < n - w && isBg[p + w]);
      if (!touches) continue;
      const d = dist(p);
      if (d >= tol * 2) continue;
      const t = Math.max(0, Math.min(1, (tol * 2 - d) / tol));
      data[i] += (255 - data[i]) * t;
      data[i + 1] += (255 - data[i + 1]) * t;
      data[i + 2] += (255 - data[i + 2]) * t;
    }
  }

  return { backdrop, dark, whitened, bounds: productBounds(img, whitened > 0 ? isBg : null, bg, tol) };
}

/**
 * The box around the product: rows and columns with enough non-backdrop
 * pixels (a few stray specks don't count).
 * @param {Pixels} img
 * @param {Uint8Array|null} isBg the whitened backdrop, or null when nothing was whitened
 * @param {{r:number,g:number,b:number}} bg
 * @param {number} tol
 */
function productBounds(img, isBg, bg, tol) {
  const { data, width: w, height: h } = img;
  const rows = new Uint32Array(h);
  const cols = new Uint32Array(w);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      let fg;
      if (isBg) fg = !isBg[p];
      else {
        // Nothing was whitened (dark backdrop or whitening off): compare with the backdrop color.
        const i = p * 4;
        const dr = data[i] - bg.r;
        const dg = data[i + 1] - bg.g;
        const db = data[i + 2] - bg.b;
        fg = Math.sqrt(dr * dr + dg * dg + db * db) > tol;
      }
      if (fg) {
        rows[y]++;
        cols[x]++;
      }
    }
  }
  const minRow = Math.max(2, Math.round(w * 0.004));
  const minCol = Math.max(2, Math.round(h * 0.004));
  const first = (a, min) => a.findIndex((v) => v >= min);
  const last = (a, min) => {
    for (let i = a.length - 1; i >= 0; i--) if (a[i] >= min) return i;
    return -1;
  };
  const y0 = first(rows, minRow);
  const x0 = first(cols, minCol);
  if (y0 < 0 || x0 < 0) return null;
  const y1 = last(rows, minRow);
  const x1 = last(cols, minCol);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * Where the product goes on the output canvas.
 * @param {{x:number,y:number,w:number,h:number}|null} bounds product box in the source
 * @param {number} srcW
 * @param {number} srcH
 * @param {keyof typeof PRESETS} preset
 * @param {number} fill how much of the canvas the product fills, 0.5–1 (of the limiting side)
 * @param {boolean} crop false = keep the whole photo, just fitted onto the canvas
 */
export function layout(bounds, srcW, srcH, preset, fill = 0.85, crop = true) {
  const f = Math.max(0.5, Math.min(1, fill));
  const box = crop && bounds ? bounds : { x: 0, y: 0, w: srcW, h: srcH };
  const p = PRESETS[preset] ?? PRESETS.square2000;
  let outW = p.w;
  let outH = p.h;
  if (!outW) {
    // Keep the shape: the product box plus the margin, longest side 2000.
    const bw = crop ? box.w / f : box.w;
    const bh = crop ? box.h / f : box.h;
    const k = 2000 / Math.max(bw, bh);
    outW = Math.max(1, Math.round(bw * k));
    outH = Math.max(1, Math.round(bh * k));
  }
  const scale = crop ? Math.min((outW * f) / box.w, (outH * f) / box.h) : Math.min(outW / box.w, outH / box.h);
  const dw = box.w * scale;
  const dh = box.h * scale;
  return { outW, outH, sx: box.x, sy: box.y, sw: box.w, sh: box.h, dx: Math.round((outW - dw) / 2), dy: Math.round((outH - dh) / 2), dw, dh, upscale: scale > 1.0001 };
}

/**
 * A safe output file name: the original name plus a suffix, never a path.
 * @param {string} original
 * @param {"jpg"|"png"} ext
 */
export function outputName(original, ext) {
  const base = String(original ?? "")
    .replace(/\.[^.]*$/, "")
    .replace(/[^\p{L}\p{N} ._()-]+/gu, "-")
    .replace(/^[ .-]+|[ .-]+$/g, "")
    .slice(0, 80);
  return `${base || "photo"}-white.${ext}`;
}
