// The only thing the web page can ask of the desktop app: bring its window back (a clicked notification).
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("persendDesktop", { showWindow: () => ipcRenderer.send("show-window") });
