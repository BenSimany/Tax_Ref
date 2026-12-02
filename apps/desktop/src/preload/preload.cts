/**
 * The preload. The entire bridge is one function over one channel: the renderer
 * can ask the main process to run a declared invocation and gets a result back.
 * Nothing else crosses (spec 9).
 *
 * CommonJS on purpose: a sandboxed preload is loaded as CJS.
 */
const { contextBridge, ipcRenderer } = require("electron");

const CHANNEL = "tax:invoke";

contextBridge.exposeInMainWorld("tax", {
  invoke: (invocation: unknown) => ipcRenderer.invoke(CHANNEL, invocation),
});
