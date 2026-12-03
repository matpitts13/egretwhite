// Egretwhite window: add product photos, see each one cleaned up (white
// backdrop, color fixed, cropped and centered at a marketplace size), then
// save them all to a folder. Photos are processed here, on this computer;
// only the finished files go to the main process, which writes them.
import { PRESETS, cleanPhoto, layout, outputName } from "../shared/photo.js";

/** Photos are cleaned at this size for the preview… */
const PREVIEW_MAX = 900;
/** …and at up to this size when saving (bigger photos are scaled down first). */
const WORK_MAX = 4000;
const MAX_PHOTOS = 300;
const MAX_FILE_BYTES = 60 * 1024 * 1024;

const $ = (id) => /** @type {any} */ (document.getElementById(id));
const el = {
  drop: $("drop"),
  browse: $("browse"),
  file: $("file"),
  status: $("status"),
  whiten: $("whiten"),
  balance: $("balance"),
  tolerance: $("tolerance"),
  tolValue: $("tol-value"),
  preset: $("preset"),
  crop: $("crop"),
  fill: $("fill"),
  fillValue: $("fill-value"),
  format: $("format"),
  photos: $("photos"),
  pill: $("photos-pill"),
  clear: $("clear"),
  summary: $("summary"),
  compare: $("compare"),
  before: $("before"),
  after: $("after"),
  afterNote: $("after-note"),
  grid: $("grid"),
  save: $("save"),
  veil: $("veil"),
};

// ---------- Settings (remembered on this computer) ----------

const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem("egretwhite.prefs") ?? "{}") ?? {};
  } catch {
    return {};
  }
})();
const clampInt = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
const settings = {
  whiten: saved.whiten !== false,
  balance: saved.balance !== false,
  tolerance: clampInt(saved.tolerance, 10, 70, 30),
  preset: Object.hasOwn(PRESETS, saved.preset) ? saved.preset : "square2000",
  crop: saved.crop !== false,
  fill: clampInt(saved.fill, 60, 100, 85),
  format: saved.format === "png" ? "png" : "jpg",
};
function remember() {
  try {
    localStorage.setItem("egretwhite.prefs", JSON.stringify(settings));
  } catch {
    // settings are a convenience
  }
}

// ---------- Photos ----------

/**
 * @typedef {object} Photo
 * @property {File} file
 * @property {string} name
 * @property {string} beforeUrl small copy of the original
 * @property {string} afterUrl cleaned preview ("" until made)
 * @property {string} note what to tell the user about this photo
 * @property {boolean} warn
 * @property {number} version settings version the preview was made with
 */

/** @type {Photo[]} */
let photos = [];
/** @type {Photo|null} */
let selected = null;
/** Bumps whenever a setting changes, so stale previews get redone. */
let version = 0;
let busy = false;

/**
 * Decodes a photo (turned upright from its camera orientation) at most `max` px on its longest side.
 * @param {File} file
 * @param {number} max
 */
async function decode(file, max) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const c = new OffscreenCanvas(w, h);
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext("2d", { willReadFrequently: true }));
    // Transparent parts of a PNG or WebP count as white, not black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, w, h);
    return { canvas: c, ctx, full: { w: bmp.width, h: bmp.height } };
  } finally {
    bmp.close();
  }
}

/**
 * Cleans one photo at a given working size and returns the finished canvas.
 * @param {File} file
 * @param {number} max working size
 * @param {number} outScale output size as a share of the preset (1 = full size)
 * @param {typeof settings} cfg the settings to use (saving uses a copy taken when it starts)
 */
async function render(file, max, outScale, cfg = settings) {
  const { canvas, ctx, full } = await decode(file, max);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const r = cleanPhoto(img, { whiten: cfg.whiten, balance: cfg.balance, tolerance: cfg.tolerance });
  ctx.putImageData(img, 0, 0);
  const L = layout(r.bounds, canvas.width, canvas.height, /** @type {any} */ (cfg.preset), cfg.fill / 100, cfg.crop);
  const outW = Math.max(1, Math.round(L.outW * outScale));
  const outH = Math.max(1, Math.round(L.outH * outScale));
  const out = new OffscreenCanvas(outW, outH);
  const octx = /** @type {OffscreenCanvasRenderingContext2D} */ (out.getContext("2d"));
  // A dark backdrop isn't whitened, so the space around the product is filled with that backdrop's own color.
  octx.fillStyle = r.dark ? `rgb(${r.backdrop.r} ${r.backdrop.g} ${r.backdrop.b})` : "#fff";
  octx.fillRect(0, 0, outW, outH);
  octx.imageSmoothingQuality = "high";
  octx.drawImage(canvas, L.sx, L.sy, L.sw, L.sh, L.dx * outScale, L.dy * outScale, L.dw * outScale, L.dh * outScale);
  // How much the product is enlarged from the original camera pixels.
  const sourcePx = (L.sw * full.w) / canvas.width;
  const enlarged = (L.dw * 1) / sourcePx;
  return { out, info: r, enlarged };
}

/** @param {ReturnType<typeof cleanPhoto>} info @param {number} enlarged */
function describe(info, enlarged) {
  if (info.dark) return { note: "Backdrop too dark to whiten; cropped only.", warn: true };
  if (!info.bounds) return { note: "Couldn't find the product; the whole photo is used.", warn: true };
  if (settings.whiten && info.whitened < 0.05) return { note: "Very little backdrop was found. Try turning “How much to whiten” up.", warn: true };
  if (enlarged > 1.6) return { note: `Small photo: enlarged ${enlarged.toFixed(1)}×, so it may look soft.`, warn: true };
  return { note: "", warn: false };
}

/** @param {OffscreenCanvas} c @param {string} type @param {number} [quality] */
async function blobOf(c, type = "image/jpeg", quality = 0.9) {
  return c.convertToBlob({ type, quality });
}

/** Remakes previews that are out of date, one at a time. */
let working = false;
async function refreshPreviews() {
  if (working) return;
  working = true;
  try {
    for (;;) {
      const p = photos.find((x) => x.version !== version);
      if (!p) break;
      const v = version;
      try {
        if (!p.beforeUrl) {
          const { canvas } = await decode(p.file, PREVIEW_MAX);
          const blob = await blobOf(canvas);
          if (!photos.includes(p)) continue; // removed meanwhile
          p.beforeUrl = URL.createObjectURL(blob);
        }
        const { out, info, enlarged } = await render(p.file, PREVIEW_MAX, PREVIEW_MAX / Math.max(PRESETS[settings.preset].w || 2000, PRESETS[settings.preset].h || 2000));
        const blob = await blobOf(out);
        if (!photos.includes(p)) continue; // removed meanwhile: its URLs were already released
        if (p.afterUrl) URL.revokeObjectURL(p.afterUrl);
        p.afterUrl = URL.createObjectURL(blob);
        Object.assign(p, describe(info, enlarged));
      } catch (err) {
        const unreadable = err instanceof DOMException && /InvalidStateError|EncodingError|decode/i.test(`${err.name} ${err.message}`);
        p.note = unreadable ? "This photo couldn't be opened. Is it a JPG, PNG or WebP?" : `Couldn't clean this photo: ${err instanceof Error ? err.message : err}`;
        p.warn = true;
      }
      // A setting changed while this one was being made: it goes round again.
      p.version = v;
      if (!photos.includes(p)) continue;
      updatePhoto(p);
    }
  } finally {
    working = false;
    renderSummary();
  }
}

/** @param {FileList|File[]} files */
function addFiles(files) {
  const list = [...files];
  const ok = list.filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name));
  const heic = list.filter((f) => /\.(heic|heif)$/i.test(f.name)).length;
  const big = ok.filter((f) => f.size > MAX_FILE_BYTES).length;
  const room = MAX_PHOTOS - photos.length;
  const take = ok.filter((f) => f.size <= MAX_FILE_BYTES).slice(0, Math.max(0, room));
  for (const f of take) photos.push({ file: f, name: f.name, beforeUrl: "", afterUrl: "", note: "Cleaning…", warn: false, version: -1 });
  const parts = [];
  if (take.length) parts.push(`Added ${take.length} ${take.length === 1 ? "photo" : "photos"}`);
  if (heic) parts.push(`${heic} HEIC ${heic === 1 ? "photo" : "photos"} skipped: on an iPhone, set Camera > Formats > Most Compatible, or share them as JPG`);
  if (big) parts.push(`${big} larger than 60 MB skipped`);
  if (ok.length - big > take.length) parts.push(`the list is full at ${MAX_PHOTOS} photos`);
  if (list.length - ok.length - heic > 0) parts.push(`${list.length - ok.length - heic} files that aren't photos skipped`);
  setStatus(parts.length ? `${parts.join(" · ")}.` : "No photos found in what you added.", !take.length);
  if (!selected && photos.length) selected = photos[0];
  renderList();
  renderSummary();
  refreshPreviews();
}

// ---------- Views ----------

function renderList() {
  el.pill.textContent = String(photos.length);
  el.clear.hidden = !photos.length;
  el.photos.replaceChildren(...photos.map(photoRow));
  el.grid.replaceChildren(...photos.map(gridTile));
  showSelected();
}

/** @param {Photo} p */
function photoRow(p) {
  const li = document.createElement("li");
  li.className = "item";
  li.dataset.key = String(photos.indexOf(p));
  const thumb = document.createElement("img");
  thumb.className = "item-thumb";
  thumb.alt = "";
  const text = document.createElement("button");
  text.type = "button";
  text.className = "item-text";
  const name = document.createElement("span");
  name.className = "item-name";
  name.textContent = p.name;
  const meta = document.createElement("span");
  meta.className = "item-meta";
  text.append(name, meta);
  text.addEventListener("click", () => select(p));
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "item-remove";
  remove.setAttribute("aria-label", `Remove ${p.name}`);
  remove.innerHTML = '<svg aria-hidden="true"><use href="#i-x" /></svg>';
  remove.addEventListener("click", () => removePhoto(p));
  li.append(thumb, text, remove);
  paintRow(li, p);
  return li;
}

/** @param {HTMLElement} li @param {Photo} p */
function paintRow(li, p) {
  const thumb = /** @type {HTMLImageElement} */ (li.querySelector(".item-thumb"));
  if (p.afterUrl && thumb.src !== p.afterUrl) thumb.src = p.afterUrl;
  const meta = li.querySelector(".item-meta");
  meta.textContent = p.version === version ? p.note || "Ready" : "Cleaning…";
  li.classList.toggle("is-warn", p.warn);
  li.classList.toggle("is-selected", p === selected);
}

/** @param {Photo} p */
function gridTile(p) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "tile";
  b.setAttribute("aria-label", `Show ${p.name}`);
  const img = document.createElement("img");
  img.alt = "";
  if (p.afterUrl) img.src = p.afterUrl;
  b.append(img);
  b.classList.toggle("is-selected", p === selected);
  b.classList.toggle("is-warn", p.warn);
  b.addEventListener("click", () => select(p));
  return b;
}

/** Updates one photo's row, tile and (if selected) the big preview. @param {Photo} p */
function updatePhoto(p) {
  const i = photos.indexOf(p);
  const li = el.photos.children[i];
  if (li) paintRow(li, p);
  const tile = el.grid.children[i];
  if (tile) {
    const img = tile.querySelector("img");
    if (p.afterUrl && img.src !== p.afterUrl) img.src = p.afterUrl;
    tile.classList.toggle("is-warn", p.warn);
  }
  if (p === selected) showSelected();
}

/** @param {Photo} p */
function select(p) {
  selected = p;
  for (const [i, x] of photos.entries()) {
    el.photos.children[i]?.classList.toggle("is-selected", x === p);
    el.grid.children[i]?.classList.toggle("is-selected", x === p);
  }
  showSelected();
}

function showSelected() {
  const p = selected;
  el.compare.hidden = !p;
  if (!p) return;
  // A photo still being cleaned (or that failed) shows nothing rather than the last photo's images.
  for (const [img, url] of [
    [el.before, p.beforeUrl],
    [el.after, p.afterUrl],
  ]) {
    if (url) img.src = url;
    else img.removeAttribute("src");
  }
  el.before.alt = `${p.name}, as taken`;
  el.after.alt = `${p.name}, cleaned up`;
  el.afterNote.textContent = p.version === version ? p.note : "Cleaning…";
  el.afterNote.classList.toggle("is-warn", p.warn);
}

function renderSummary() {
  el.save.disabled = !photos.length || busy;
  if (!photos.length) {
    el.summary.textContent = "Add photos to see them cleaned up here.";
    return;
  }
  const preset = PRESETS[settings.preset];
  const pending = photos.filter((p) => p.version !== version).length;
  const warn = photos.filter((p) => p.warn).length;
  const parts = [`${photos.length} ${photos.length === 1 ? "photo" : "photos"}`, preset.w ? `${preset.w} × ${preset.h} px` : "original shape"];
  if (pending) parts.push(`cleaning ${pending}…`);
  if (warn) parts.push(`${warn} to check (marked in the list)`);
  el.summary.textContent = parts.join(" · ");
}

/** @param {Photo} p */
function removePhoto(p) {
  const i = photos.indexOf(p);
  if (i < 0) return;
  photos.splice(i, 1);
  for (const u of [p.beforeUrl, p.afterUrl]) if (u) URL.revokeObjectURL(u);
  if (selected === p) selected = photos[Math.min(i, photos.length - 1)] ?? null;
  renderList();
  renderSummary();
  el.photos.querySelectorAll(".item-remove")[Math.min(i, photos.length - 1)]?.focus();
}

// ---------- Saving ----------

async function saveAll() {
  if (busy || !photos.length) return;
  let folder;
  try {
    folder = await window.api.pickFolder();
  } catch (err) {
    return setStatus(`Couldn't open the folder picker: ${err instanceof Error ? err.message : err}`, true);
  }
  if (!folder) return;
  busy = true;
  renderSummary();
  let done = 0;
  const failed = [];
  // The whole batch uses the settings as they were when saving started.
  const cfg = { ...settings };
  const ext = cfg.format;
  const batch = [...photos];
  try {
    for (const p of batch) {
      setStatus(`Saving ${done + failed.length + 1} of ${batch.length}…`);
      try {
        const { out } = await render(p.file, WORK_MAX, 1, cfg);
        const blob = await blobOf(out, ext === "png" ? "image/png" : "image/jpeg", 0.92);
        await window.api.writeImage(folder.token, outputName(p.name, ext), new Uint8Array(await blob.arrayBuffer()));
        done++;
      } catch (err) {
        failed.push(`${p.name} (${err instanceof Error ? err.message : err})`);
      }
    }
  } finally {
    busy = false;
    renderSummary();
  }
  setStatus(failed.length ? `Saved ${done} to ${folder.folder}. Couldn't save: ${failed.join(", ")}.` : `Saved ${done} ${done === 1 ? "photo" : "photos"} to ${folder.folder}.`, failed.length > 0);
  if (done) window.api.openFolder(folder.token).catch(() => {});
}

function setStatus(text, isError = false) {
  el.status.textContent = text;
  el.status.classList.toggle("is-error", isError);
}

// ---------- Controls ----------

for (const [id, p] of Object.entries(PRESETS)) el.preset.add(new Option(p.label, id));
el.whiten.checked = settings.whiten;
el.balance.checked = settings.balance;
el.tolerance.value = String(settings.tolerance);
el.preset.value = settings.preset;
el.crop.checked = settings.crop;
el.fill.value = String(settings.fill);
el.format.value = settings.format;
const showValues = () => {
  el.tolValue.textContent = `(${settings.tolerance})`;
  el.fillValue.textContent = `${settings.fill}%`;
  el.fill.disabled = !settings.crop;
  el.tolerance.disabled = !settings.whiten;
};
showValues();

let changeTimer = 0;
/** A setting changed: every preview is redone (after a short pause while dragging a slider). */
function settingsChanged() {
  remember();
  showValues();
  version++;
  for (const p of photos) updatePhoto(p);
  renderSummary();
  clearTimeout(changeTimer);
  changeTimer = window.setTimeout(refreshPreviews, 250);
}
el.whiten.addEventListener("change", () => ((settings.whiten = el.whiten.checked), settingsChanged()));
el.balance.addEventListener("change", () => ((settings.balance = el.balance.checked), settingsChanged()));
el.crop.addEventListener("change", () => ((settings.crop = el.crop.checked), settingsChanged()));
el.preset.addEventListener("change", () => ((settings.preset = el.preset.value), settingsChanged()));
el.tolerance.addEventListener("input", () => ((settings.tolerance = Number(el.tolerance.value)), settingsChanged()));
el.fill.addEventListener("input", () => ((settings.fill = Number(el.fill.value)), settingsChanged()));
el.format.addEventListener("change", () => {
  settings.format = el.format.value === "png" ? "png" : "jpg";
  remember();
});

el.browse.addEventListener("click", () => el.file.click());
el.file.addEventListener("change", () => {
  const files = [...(el.file.files ?? [])];
  el.file.value = "";
  addFiles(files);
});
el.save.addEventListener("click", saveAll);

let clearArmed = 0;
el.clear.addEventListener("click", () => {
  if (!clearArmed) {
    el.clear.textContent = `Click again to remove all ${photos.length}`;
    clearArmed = window.setTimeout(() => ((clearArmed = 0), (el.clear.textContent = "Clear all")), 4000);
    return;
  }
  clearTimeout(clearArmed);
  clearArmed = 0;
  el.clear.textContent = "Clear all";
  for (const p of photos) for (const u of [p.beforeUrl, p.afterUrl]) if (u) URL.revokeObjectURL(u);
  photos = [];
  selected = null;
  renderList();
  renderSummary();
  setStatus("Cleared. Your original photos weren't touched.");
});

// Feedback menu: the main process opens a ready-made email in the user's mail app.
const feedbackMenu = $("feedback-menu");
feedbackMenu.addEventListener("click", async (e) => {
  const kind = e.target.closest("[data-feedback]")?.dataset.feedback;
  if (!kind) return;
  feedbackMenu.hidePopover();
  try {
    await window.api.feedback(kind);
    setStatus("Opening your email app… If nothing opens, write to support@ravenburst.com.");
  } catch (err) {
    setStatus(`Couldn't open your email app. Write to support@ravenburst.com. (${err instanceof Error ? err.message : err})`, true);
  }
});

document.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || e.altKey || e.shiftKey) return;
  const k = e.key.toLowerCase();
  if (k === "s") {
    e.preventDefault();
    saveAll();
  } else if (k === "o") {
    e.preventDefault();
    el.file.click();
  }
});

// Photos can be dropped anywhere in the window.
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (dragDepth++ === 0) {
    el.veil.hidden = false;
    el.drop.classList.add("is-over");
  }
});
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
});
const endDrag = () => {
  dragDepth = 0;
  el.veil.hidden = true;
  el.drop.classList.remove("is-over");
};
window.addEventListener("dragleave", (e) => {
  if (!hasFiles(e)) return;
  if (--dragDepth <= 0) endDrag();
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  endDrag();
  if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
});

renderList();
renderSummary();

// Test hooks for `npm run smoke`.
// @ts-ignore
window.__smokeReady = document.fonts.ready.then(() => true);
// @ts-ignore
window.__smokeAdd = async (files) => {
  addFiles(files.map((f) => new File([new Uint8Array(f.bytes)], f.name, { type: f.type })));
  while (working || photos.some((p) => p.version !== version)) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return photos.map((p) => ({ name: p.name, note: p.note, warn: p.warn }));
};
// @ts-ignore
window.__smokeSet = async (key, value) => {
  const box = { whiten: el.whiten, balance: el.balance, crop: el.crop }[key];
  if (box) {
    box.checked = value;
    box.dispatchEvent(new Event("change"));
  } else {
    const ctl = { preset: el.preset, fill: el.fill, tolerance: el.tolerance }[key];
    ctl.value = String(value);
    ctl.dispatchEvent(new Event(key === "preset" ? "change" : "input"));
  }
  await new Promise((r) => setTimeout(r, 300));
  while (working || photos.some((p) => p.version !== version)) await new Promise((r) => setTimeout(r, 50));
  return true;
};
// Full-size output of photo i, as PNG bytes, for the smoke test to check.
// @ts-ignore
window.__smokeExport = async (i) => {
  const { out, info } = await render(photos[i].file, WORK_MAX, 1);
  const blob = await blobOf(out, "image/png");
  return { w: out.width, h: out.height, info: { dark: info.dark, whitened: info.whitened, bounds: info.bounds }, bytes: [...new Uint8Array(await blob.arrayBuffer())] };
};
// @ts-ignore
window.__smokeSelect = (i) => select(photos[i]);
// Draws a realistic test photo: a product with a soft shadow on a warm gray
// backdrop with a vignette and sensor noise. Returns JPG bytes.
// @ts-ignore
window.__smokeMakePhoto = async (kind) => {
  const [w, h] = kind === "small" ? [400, 300] : [4000, 3000];
  // A product already cut out onto a transparent background (a PNG).
  if (kind === "clear") {
    const c = new OffscreenCanvas(w, h);
    const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext("2d"));
    ctx.fillStyle = "rgb(40,110,60)";
    ctx.beginPath();
    ctx.roundRect(1400, 700, 1300, 1600, 60);
    ctx.fill();
    const blob = await c.convertToBlob({ type: "image/png" });
    return [...new Uint8Array(await blob.arrayBuffer())];
  }
  const c = new OffscreenCanvas(w, h);
  const ctx = /** @type {OffscreenCanvasRenderingContext2D} */ (c.getContext("2d"));
  const [bg, edge, product] = {
    mug: ["rgb(205,195,180)", "rgb(178,168,152)", "rgb(180,30,35)"],
    small: ["rgb(205,195,180)", "rgb(178,168,152)", "rgb(180,30,35)"],
    pale: ["rgb(226,226,230)", "rgb(204,204,210)", "rgb(196,170,128)"],
    dark: ["rgb(40,40,46)", "rgb(25,25,30)", "rgb(230,200,40)"],
  }[kind];
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.hypot(w, h) / 2);
  g.addColorStop(0, bg);
  g.addColorStop(1, edge);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const s = w / 1600;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.35)";
  ctx.shadowBlur = 40 * s;
  ctx.shadowOffsetY = 24 * s;
  ctx.fillStyle = product;
  ctx.beginPath();
  ctx.roundRect(620 * s, 380 * s, 360 * s, 440 * s, 30 * s);
  ctx.fill();
  ctx.restore();
  // A handle and a white label inside the product (the label must stay white, not vanish).
  ctx.strokeStyle = product;
  ctx.lineWidth = 46 * s;
  ctx.beginPath();
  ctx.arc(1000 * s, 600 * s, 90 * s, -Math.PI / 2, Math.PI / 2);
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.fillRect(680 * s, 540 * s, 240 * s, 90 * s);
  const img = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 8;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
  const blob = await c.convertToBlob({ type: "image/jpeg", quality: 0.9 });
  return [...new Uint8Array(await blob.arrayBuffer())];
};
