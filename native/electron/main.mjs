/**
 * Desktop shell for the person who is sharing from a laptop.
 *
 * The website inside this window still calls getDisplayMedia. Electron
 * answers that call itself:
 *
 * - One screen is used immediately. Several screens are asked once and
 *   remembered until quit, so a reload does not ask again.
 * - backgroundThrottling is off, and Chromium's background timer throttling
 *   is disabled, so minimizing this window does not freeze the page the way
 *   a background browser tab does.
 *
 * macOS still shows its Screen Recording permission the first time. That
 * permission persists. This does not capture while the machine is asleep.
 *
 *   npm install
 *   npm run dev          # terminal 1
 *   npm run desktop      # terminal 2
 *
 * LIVESHARE_URL overrides the page. Default is the local dev server.
 */
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, session } from "electron";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseInitial } from "./sources.mjs";

const startUrl = process.env.LIVESHARE_URL ?? "http://127.0.0.1:43123";
const here = dirname(fileURLToPath(import.meta.url));

app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");

let rememberedSourceId = "";
let mainWindow = null;
let chooseInFlight = null;

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
      });
      const decision = chooseInitial(sources, rememberedSourceId);
      const chosen = decision.ask ? await chooseScreen(sources) : decision.source;
      if (!chosen) {
        callback(null);
        return;
      }
      rememberedSourceId = chosen.id;
      callback({ video: chosen });
    } catch (error) {
      // Linux PipeWire can throw here and insist on its own portal.
      console.error("LiveShare could not list screens.", error);
      callback(null);
    }
  });

  await warnIfServerDown(startUrl);

  mainWindow = new BrowserWindow({
    width: 1100,
    height: 800,
    title: "LiveShare",
    autoHideMenuBar: true,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  await mainWindow.loadURL(startUrl);
});

app.on("window-all-closed", () => {
  app.quit();
});

async function chooseScreen(sources) {
  const remembered = rememberedSource(sources, rememberedSourceId);
  if (remembered) return remembered;
  if (!chooseInFlight) {
    chooseInFlight = askForScreen(sources).finally(() => {
      chooseInFlight = null;
    });
  }
  return chooseInFlight;
}

function askForScreen(sources) {
  if (sources.length === 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (id) => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener("liveshare-screen", onChoice);
      if (!picker.isDestroyed()) picker.close();
      resolve(sources.find((source) => source.id === id) ?? null);
    };
    const onChoice = (_event, id) => finish(typeof id === "string" ? id : "");
    const picker = new BrowserWindow({
      parent: mainWindow ?? undefined,
      modal: mainWindow !== null,
      width: 460,
      height: 440,
      title: "Share a screen",
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(here, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    ipcMain.on("liveshare-screen", onChoice);
    picker.on("closed", () => finish(""));
    void picker.loadFile(join(here, "picker.html")).then(() => {
      const payload = sources.map((source) => ({ id: source.id, name: source.name }));
      return picker.webContents.executeJavaScript(
        `window.renderScreens(${JSON.stringify(payload)})`,
      );
    }).catch((error) => {
      console.error("LiveShare could not open the screen list.", error);
      finish("");
    });
  });
}

async function warnIfServerDown(url) {
  try {
    const health = new URL("/api/health", url);
    const response = await fetch(health);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    console.error(error);
    dialog.showErrorBox(
      "LiveShare isn't running",
      `Could not reach ${url}.\n\nStart the server with npm run dev, or set LIVESHARE_URL to the server you want.`,
    );
  }
}
