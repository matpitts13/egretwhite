// The bridge between the window and the main process: named calls, nothing
// else. (CommonJS, because sandboxed preloads can't be ES modules.)
const { contextBridge, ipcRenderer } = require("electron");

async function call(channel, payload) {
  const r = await ipcRenderer.invoke(channel, payload);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

contextBridge.exposeInMainWorld("api", {
  pickFolder: () => call("egretwhite:pick-folder"),
  writeImage: (token, name, bytes) => call("egretwhite:write-image", { token, name, bytes }),
  openFolder: (token) => call("egretwhite:open-folder", { token }),
  feedback: (kind) => call("egretwhite:feedback", { kind }),
});
