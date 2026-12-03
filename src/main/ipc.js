// The only things the window can ask the main process to do: pick a folder
// for the cleaned photos, write each photo into it, open that folder, and open
// a feedback email. The window can only write into a folder the user chose,
// with names checked here, and never overwrites a file.
import { BrowserWindow, app, dialog, ipcMain, shell } from "electron";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkFeedbackPayload, feedbackMailto } from "./feedback.js";
import { checkImageName, checkImageBytes } from "./validate.js";

export const CHANNELS = {
  pickFolder: "egretwhite:pick-folder",
  writeImage: "egretwhite:write-image",
  openFolder: "egretwhite:open-folder",
  feedback: "egretwhite:feedback",
};

/**
 * Wraps a handler so the window always gets { ok, value } or { ok:false, error }.
 * @param {string} channel
 * @param {(e: Electron.IpcMainInvokeEvent, p: unknown) => Promise<unknown>} fn
 */
function handle(channel, fn) {
  ipcMain.removeHandler(channel);
  ipcMain.handle(channel, async (e, p) => {
    try {
      // Only Egretwhite's own page may ask.
      if (!e.senderFrame?.url.startsWith("app://egretwhite/")) throw new Error("Not allowed.");
      return { ok: true, value: await fn(e, p) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

/** Folders the user picked, by a random token (the window never sends a path). @type {Map<string, string>} */
const folders = new Map();

/** @param {unknown} p */
function folderFor(p) {
  const token = /** @type {any} */ (p)?.token;
  const dir = typeof token === "string" ? folders.get(token) : undefined;
  if (!dir) throw new Error("Choose a folder first.");
  return dir;
}

export function registerIpc() {
  handle(CHANNELS.pickFolder, async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const opts = {
      title: "Choose where to save the cleaned photos",
      defaultPath: app.getPath("pictures"),
      properties: /** @type {const} */ (["openDirectory", "createDirectory"]),
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths[0]) return null;
    const token = crypto.randomUUID();
    folders.set(token, r.filePaths[0]);
    return { token, folder: r.filePaths[0] };
  });

  handle(CHANNELS.writeImage, async (_e, p) => {
    const dir = folderFor(p);
    const name = checkImageName(/** @type {any} */ (p)?.name);
    const bytes = checkImageBytes(/** @type {any} */ (p)?.bytes, name);
    // Never overwrite: "photo-white.jpg", then "photo-white (2).jpg", …
    const ext = path.extname(name);
    const stem = name.slice(0, -ext.length);
    for (let n = 1; n < 1000; n++) {
      const file = path.join(dir, n === 1 ? name : `${stem} (${n})${ext}`);
      try {
        await fs.writeFile(file, bytes, { flag: "wx" });
        return { path: file };
      } catch (err) {
        if (/** @type {any} */ (err).code !== "EEXIST") throw err;
      }
    }
    throw new Error(`Too many files named ${name}.`);
  });

  handle(CHANNELS.openFolder, async (_e, p) => {
    const problem = await shell.openPath(folderFor(p));
    if (problem) throw new Error(problem);
    return { opened: true };
  });

  handle(CHANNELS.feedback, async (_e, p) => {
    const { kind } = checkFeedbackPayload(p);
    const info = { appName: "Egretwhite", version: app.getVersion(), os: `Windows ${os.release()} (${process.arch}), Electron ${process.versions.electron}` };
    await shell.openExternal(feedbackMailto(kind, info));
    return { opened: true };
  });
}
