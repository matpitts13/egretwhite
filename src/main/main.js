// Egretwhite: main process. Serves the window's files from app://egretwhite/ (ES
// modules under a strict Content Security Policy) and registers the IPC calls
// in ipc.js. Nothing in the window touches the disk directly.
import { app, BrowserWindow, net, protocol } from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerIpc } from "./ipc.js";
import { resolveAppUrl, servedFolders } from "./serve.js";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.join(SRC, "..");
const SERVED = servedFolders(SRC, ROOT);

if (process.env.EGRETWHITE_USER_DATA) app.setPath("userData", process.env.EGRETWHITE_USER_DATA);

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function serveApp() {
  protocol.handle("app", (request) => {
    const file = resolveAppUrl(request.url, SERVED);
    if (!file) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 820,
    minHeight: 560,
    title: "Egretwhite",
    icon: path.join(ROOT, "build", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(SRC, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  // The window never opens popups or navigates away (a stray drop would otherwise open the file).
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadURL("app://egretwhite/renderer/index.html");
  if (process.env.EGRETWHITE_SMOKE) smokeTest(win, process.env.EGRETWHITE_SMOKE);
}

/**
 * `npm run smoke`: makes sample product photos (a warm gray backdrop with a
 * vignette, noise and a shadow), cleans them, and checks the saved pixels:
 * the backdrop must be pure white, the product kept and centered at the
 * chosen fill. Also checks a dark-backdrop photo is left alone.
 * @param {BrowserWindow} win
 * @param {string} outFile screenshot path (smoke.png)
 */
function smokeTest(win, outFile) {
  const problems = [];
  win.webContents.on("console-message", (e) => {
    const level = e.level ?? "info";
    if (level === "error" || level === "warning") problems.push(`${level}: ${e.message}`);
  });
  win.webContents.on("render-process-gone", (_e, d) => problems.push(`renderer gone: ${d.reason}`));
  const expect = (ok, what) => {
    if (!ok) problems.push(what);
  };
  win.webContents.once("did-finish-load", async () => {
    const fs = await import("node:fs");
    const { nativeImage } = await import("electron");
    const js = (code) => win.webContents.executeJavaScript(code);
    const out = (suffix) => outFile.replace(/\.png$/, suffix);
    const shot = async (suffix) => {
      await new Promise((r) => setTimeout(r, 400)); // capturePage can return the previous frame
      fs.writeFileSync(out(suffix), (await win.webContents.capturePage()).toPNG());
    };
    /** Reads a PNG and reports its corners, center and the box around non-white pixels. */
    const inspect = (bytes) => {
      const img = nativeImage.createFromBuffer(Buffer.from(bytes));
      const { width: w, height: h } = img.getSize();
      const px = img.toBitmap(); // BGRA
      const at = (x, y) => {
        const i = (y * w + x) * 4;
        return [px[i + 2], px[i + 1], px[i]];
      };
      let x0 = w;
      let y0 = h;
      let x1 = -1;
      let y1 = -1;
      for (let y = 0; y < h; y += 2) {
        for (let x = 0; x < w; x += 2) {
          const [r, g, b] = at(x, y);
          if (r < 245 || g < 245 || b < 245) {
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x);
            y0 = Math.min(y0, y);
            y1 = Math.max(y1, y);
          }
        }
      }
      // "body": a point on the left side of the product, away from the mug's white label.
      return { w, h, corners: [at(3, 3), at(w - 4, 3), at(3, h - 4), at(w - 4, h - 4)], body: x1 > x0 ? at(x0 + Math.round((x1 - x0) * 0.08), (y0 + y1) >> 1) : [255, 255, 255], box: { x0, y0, x1, y1 } };
    };
    try {
      await js("window.__smokeReady");
      await shot("-empty.png");
      const photos = [];
      for (const kind of ["mug", "pale", "dark", "small", "clear"]) photos.push({ name: kind === "clear" ? "clear.png" : `${kind}.jpg`, type: kind === "clear" ? "image/png" : "image/jpeg", bytes: await js(`window.__smokeMakePhoto(${JSON.stringify(kind)})`) });
      for (const p of photos) fs.writeFileSync(out(`-input-${p.name}`), Buffer.from(p.bytes));
      const list = await js(`window.__smokeAdd(${JSON.stringify(photos)})`);
      for (const p of list) console.log(`${p.name}: ${p.note || "ready"}`);
      expect(list.find((p) => p.name === "dark.jpg")?.warn, "the dark-backdrop photo should be flagged");
      expect(!list.find((p) => p.name === "mug.jpg")?.warn, "the mug photo shouldn't need checking");
      expect(list.find((p) => p.name === "small.jpg")?.warn, "the small photo should be flagged as enlarged");
      expect(!list.find((p) => p.name === "clear.png")?.warn, "a transparent PNG should be treated as white, not a dark backdrop");
      await shot("-preview.png");

      for (const [i, name] of [
        [0, "mug"],
        [1, "pale"],
      ]) {
        const r = await js(`window.__smokeExport(${i})`);
        fs.writeFileSync(out(`-output-${name}.png`), Buffer.from(r.bytes));
        const s = inspect(r.bytes);
        console.log(`${name}: ${s.w}×${s.h}, whitened ${(r.info.whitened * 100).toFixed(0)}%, corners ${JSON.stringify(s.corners[0])}, body ${JSON.stringify(s.body)}, product box ${JSON.stringify(s.box)}`);
        expect(s.w === 2000 && s.h === 2000, `${name}: expected 2000×2000, got ${s.w}×${s.h}`);
        expect(s.corners.every((c) => c.every((v) => v === 255)), `${name}: corners not pure white ${JSON.stringify(s.corners)}`);
        const bw = s.box.x1 - s.box.x0;
        const bh = s.box.y1 - s.box.y0;
        const fill = Math.max(bw / s.w, bh / s.h);
        expect(fill > 0.75 && fill < 0.92, `${name}: product fills ${(fill * 100).toFixed(0)}%, expected about 85%`);
        const cx = (s.box.x0 + s.box.x1) / 2 / s.w;
        const cy = (s.box.y0 + s.box.y1) / 2 / s.h;
        expect(Math.abs(cx - 0.5) < 0.03 && Math.abs(cy - 0.5) < 0.03, `${name}: product not centered (${cx.toFixed(2)}, ${cy.toFixed(2)})`);
      }
      // The mug is red: its middle must still be red after cleaning.
      const mug = inspect((await js("window.__smokeExport(0)")).bytes);
      expect(mug.body[0] > 150 && mug.body[1] < 90 && mug.body[2] < 90, `the mug should stay red: ${JSON.stringify(mug.body)}`);

      // Other shapes.
      await js(`window.__smokeSet("preset", "landscape2000")`);
      let r = await js("window.__smokeExport(0)");
      expect(r.w === 2000 && r.h === 1500, `landscape preset: ${r.w}×${r.h}`);
      await js(`window.__smokeSet("preset", "original")`);
      r = await js("window.__smokeExport(0)");
      expect(Math.max(r.w, r.h) === 2000, `original shape: longest side ${Math.max(r.w, r.h)}`);
      await js(`window.__smokeSet("preset", "square2000")`);
      await js(`window.__smokeSet("crop", false)`);
      r = await js("window.__smokeExport(0)");
      expect(r.w === 2000 && r.h === 2000, `no-crop: ${r.w}×${r.h}`);
      await js(`window.__smokeSet("crop", true)`);
      await js("window.__smokeSelect(1)");
      await shot("-pale.png");
      await js("window.__smokeSelect(2)");
      await shot("-dark.png");
      await js(`document.getElementById("feedback-menu").showPopover()`);
      await shot("-feedback.png");
      await js(`document.getElementById("feedback-menu").hidePopover()`);
    } catch (err) {
      problems.push(`smoke crashed: ${err instanceof Error ? err.message : err}`);
    }
    console.log(problems.length ? `SMOKE problems:\n${problems.join("\n")}` : "SMOKE ok: no console errors");
    app.exit(problems.length ? 1 : 0);
  });
}

app.setAppUserModelId("app.flockton.egretwhite");

if (!process.env.EGRETWHITE_SMOKE && !app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});
// The app never asks for camera, microphone, location or notifications.
app.on("web-contents-created", (_e, contents) => {
  contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
});

app.whenReady().then(() => {
  serveApp();
  registerIpc();
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
