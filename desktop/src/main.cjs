const path = require("node:path");
const { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, nativeImage, session, shell, Tray } = require("electron");
const { isAppUrl, isSafeExternal } = require("./links.cjs");
const { pickerHtml } = require("./picker.cjs");

const APP_URL = process.env.PERSEND_URL ?? "https://persend.up.railway.app";
const START_URL = new URL("/login", APP_URL).href; // Signed-in people are sent on to their workspace.
const ALLOWED = new Set(["notifications", "media", "clipboard-sanitized-write", "fullscreen", "display-capture"]);
const webPreferences = { sandbox: true, contextIsolation: true, nodeIntegration: false };
let window;
let tray;
let quitting = false;

function show() {
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

/** Closing the window leaves PerSend here, still connected, so notifications keep arriving. */
function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "../build/icon.png")).resize({ width: 32, height: 32 }));
  tray.setToolTip("PerSend");
  tray.setContextMenu(Menu.buildFromTemplate([{ label: "Open PerSend", click: show }, { type: "separator" }, { label: "Quit PerSend", click: () => app.quit() }]));
  tray.on("click", show);
}

/** Asks which screen or window to share. Resolves to nothing when the person backs out. */
async function chooseSource() {
  const sources = await desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 240, height: 135 } });
  const html = pickerHtml(sources.map((s) => ({ name: s.name, thumbnail: `data:image/jpeg;base64,${s.thumbnail.toJPEG(70).toString("base64")}` })));
  const picker = new BrowserWindow({ parent: window, modal: true, width: 720, height: 560, title: "Share your screen", autoHideMenuBar: true, webPreferences });
  return new Promise((resolve) => {
    // The page has no script: a choice is a link with a scheme of our own, which never loads.
    picker.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      resolve(sources[url.slice("persend-pick:".length)]);
      picker.close();
    });
    picker.on("closed", () => resolve(undefined));
    void picker.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  });
}

function open(url) {
  if (isSafeExternal(url)) void shell.openExternal(url);
}

function createWindow() {
  window = new BrowserWindow({
    width: 1280, height: 820, minWidth: 380, minHeight: 500, title: "PerSend",
    webPreferences: { ...webPreferences, preload: path.join(__dirname, "preload.cjs") },
  });
  window.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    window.hide();
    tray.displayBalloon({ title: "PerSend is still running", content: "Quit it from the icon near the clock.", noSound: true, respectQuietTime: true });
  });
  window.webContents.on("did-fail-load", async (_event, code, description, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3: the page itself cancelled the load
    const { response } = await dialog.showMessageBox(window, {
      type: "error", message: "PerSend couldn't connect", detail: `Check your internet connection.\n\n${description}`,
      buttons: ["Try again", "Quit"], cancelId: 1,
    });
    if (response === 0) void window.loadURL(START_URL).catch(() => {});
    else app.quit();
  });
  void window.loadURL(START_URL).catch(() => {});
}

app.on("web-contents-created", (_event, contents) => {
  contents.on("will-navigate", (event, url) => {
    if (isAppUrl(url, APP_URL)) return;
    event.preventDefault();
    open(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url, APP_URL)) return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences } };
    open(url);
    return { action: "deny" };
  });
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => window && show());
  app.on("before-quit", () => (quitting = true));
  ipcMain.on("show-window", (event) => {
    if (isAppUrl(event.senderFrame?.url ?? "", APP_URL)) show();
  });
  app.whenReady().then(() => {
    app.setAppUserModelId("app.persend.desktop"); // Windows needs this to show notifications.
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" }]));
    session.defaultSession.setPermissionRequestHandler((_contents, permission, done, details) =>
      done(ALLOWED.has(permission) && isAppUrl(details.requestingUrl, APP_URL)));
    session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => ALLOWED.has(permission) && isAppUrl(origin, APP_URL));
    session.defaultSession.setDisplayMediaRequestHandler(async (request, done) => {
      const source = isAppUrl(request.securityOrigin, APP_URL) ? await chooseSource() : undefined;
      // Nothing refuses the request.
      done(source ? { video: source } : null);
    });
    createTray();
    createWindow();
  });
}
