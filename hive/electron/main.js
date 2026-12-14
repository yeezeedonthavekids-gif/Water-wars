// Hive desktop app: runs the Hive server inside Electron and shows it in a frameless window.
// Your data (vault, chats, keys) lives in the app's user-data folder, not next to the .exe.
import { app, BrowserWindow, shell, Menu } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
if (!app.requestSingleInstanceLock()) app.quit();

let win = null;
let server = null;

async function boot() {
  const userData = app.getPath("userData");
  process.env.HIVE_DATA ??= path.join(userData, "data");
  process.env.HIVE_ENV_FILE ??= path.join(userData, ".env");
  server = await import("../server.js");
  // A fixed port keeps your settings (they're saved per address); fall back to any free port.
  let addr;
  try {
    addr = await server.startServer({ port: Number(process.env.PORT || 4321), host: "127.0.0.1" });
  } catch {
    addr = await server.startServer({ port: 0, host: "127.0.0.1" });
  }
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    backgroundColor: "#020108",
    title: "Hive",
    icon: path.join(here, "..", "build", "icon.png"),
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#00000000", symbolColor: "#cfc8f0", height: 56 },
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  win.once("ready-to-show", () => win.show());
  // Links open in your normal browser, never inside Hive.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(`http://127.0.0.1:${addr.port}`)) {
      e.preventDefault();
      if (/^https?:/.test(url)) shell.openExternal(url);
    }
  });
  await win.loadURL(`http://127.0.0.1:${addr.port}/?desktop=1`);
}

app.on("second-instance", () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});
app.whenReady().then(boot).catch((err) => {
  console.error(err);
  app.quit();
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => server?.stopAll());
