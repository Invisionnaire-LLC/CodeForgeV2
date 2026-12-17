import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  Notification,
  nativeImage,
  type Rectangle,
  session,
  shell,
  Tray,
} from "electron";
import { loopbackPort } from "./port.ts";
import { resolveShellPath, runWithTimeout } from "./shellPath.ts";
import { runSmoke } from "./smoke.ts";
import { createSupervisor, type ServerReady } from "./supervisor.ts";

const PROTOCOL = "codeforge";
const smoke = process.argv.includes("--smoke");
const devRoot = process.env.CODEFORGE_DEV_ROOT;

/** Where the server and web client live: next to the app when packaged, the checkout otherwise. */
function serverEntry(): { entry: string; webDir: string } {
  if (app.isPackaged) {
    return {
      entry: path.join(process.resourcesPath, "server", "server.mjs"),
      webDir: path.join(process.resourcesPath, "web"),
    };
  }
  const root = devRoot ?? path.resolve(__dirname, "../../..");
  return {
    entry: path.join(root, "packages", "server", "src", "main.ts"),
    webDir: path.join(root, "packages", "web", "dist"),
  };
}

interface ShellSettings {
  /** Host mode: keep the server reachable for paired devices on the network (11). Off by default. */
  remoteAccess: boolean;
  bounds?: Rectangle;
  maximized?: boolean;
  /** The local server's last port, asked for again so the page keeps its origin (decision 367). */
  port?: number;
}

const settingsFile = () => path.join(app.getPath("userData"), "shell.json");
function readSettings(): ShellSettings {
  try {
    return { remoteAccess: false, ...JSON.parse(readFileSync(settingsFile(), "utf8")) };
  } catch {
    return { remoteAccess: false };
  }
}
function writeSettings(next: ShellSettings) {
  try {
    writeFileSync(settingsFile(), JSON.stringify(next, null, 2));
  } catch {
    // Settings are a convenience; failing to save them never breaks the app.
  }
}

let settings: ShellSettings = { remoteAccess: false };
let window: BrowserWindow | null = null;
let pendingLink: string | null = null;
let quitting = false;
const smokeData = smoke ? mkdtempSync(path.join(tmpdir(), "codeforge-smoke-")) : null;

const log = (line: string) => {
  if (smoke || !app.isPackaged) console.log(`[server] ${line}`);
};

/** `codeforge://thread/<id>` → `/thread/<id>`. Anything else opens the app's home. */
function linkPath(argv: readonly string[]): string | null {
  const link = argv.find((a) => a.startsWith(`${PROTOCOL}://`));
  if (!link) return null;
  try {
    const url = new URL(link);
    const pathPart = `${url.host}${url.pathname}`.replace(/\/+$/, "");
    return /^thread\/[\w-]+$/.test(pathPart) ? `/${pathPart}` : "/";
  } catch {
    return "/";
  }
}

const { entry, webDir } = serverEntry();
let supervisor: ReturnType<typeof createSupervisor>;

/** The login shell's PATH, so provider CLIs installed through it are found (11). */
const pathCacheFile = () => path.join(app.getPath("userData"), "shell-path.txt");
function shellPath(): Promise<string | undefined> {
  return resolveShellPath({
    platform: process.platform,
    env: process.env,
    run: runWithTimeout,
    readCache: () => {
      try {
        return readFileSync(pathCacheFile(), "utf8").trim() || null;
      } catch {
        return null;
      }
    },
    writeCache: (value) => {
      try {
        writeFileSync(pathCacheFile(), value);
      } catch {
        // A cache only: the next launch probes again.
      }
    },
  });
}
let childPath: string | undefined;

/** The port the server listens on; a local one is remembered across launches (decision 367). */
async function serverPort(): Promise<number> {
  if (smoke) return 0;
  if (settings.remoteAccess) return 4319;
  const port = await loopbackPort(settings.port);
  if (port !== settings.port) {
    settings = { ...settings, port };
    writeSettings(settings);
  }
  return port;
}

/** Created once settings are read: remote access decides the bind address. */
function makeSupervisor(port: number) {
  return createSupervisor({
    execPath: process.execPath,
    entry,
    args: [
      "serve",
      "--ready-json",
      "--exit-with-parent",
      // 4319 when other devices need a known address (remote access); otherwise the port from
      // the last launch, so the page's origin and its stored choices stay put (decision 367).
      "--port",
      String(port),
      "--web-dir",
      webDir,
      ...(smokeData ? ["--data-dir", smokeData] : []),
      ...(settings.remoteAccess ? ["--host", "0.0.0.0", "--allow-lan"] : []),
    ],
    env: smoke
      ? { ...process.env, CODEFORGE_PROVIDERS: "replay" }
      : { ...process.env, ...(childPath ? { PATH: childPath } : {}) },
    log,
    onReady(ready) {
      lastDataDir = ready.dataDir;
      if (smoke) {
        void finishSmoke(ready);
        return;
      }
      void window?.loadURL(`${ready.url}${pendingLink ?? "/"}`);
      pendingLink = null;
    },
    onDown({ fatal, reason }) {
      if (smoke) {
        console.error(`smoke: server stopped (${reason})`);
        app.exit(1);
        return;
      }
      void window?.loadFile(path.join(__dirname, "..", "static", "error.html"), {
        query: { reason, fatal: String(fatal) },
      });
    },
  });
}

/**
 * The window side of the smoke: the renderer signs in through the preload bridge and connects.
 * The page reports its connection on the root element (`data-connection`, set by the web client's
 * AppShell), since a live connection shows no text to look for (decision 201).
 */
async function smokeWindow(ready: ServerReady): Promise<void> {
  createWindow();
  const win = window;
  if (!win) throw new Error("no window");
  await win.loadURL(ready.url);
  const deadline = Date.now() + 20_000;
  let state = "";
  while (Date.now() < deadline) {
    state = String(
      await win.webContents.executeJavaScript("document.documentElement.dataset.connection ?? ''"),
    );
    if (state === "live") return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`the window never connected (connection: ${state || "not reported"})`);
}

async function finishSmoke(ready: ServerReady) {
  try {
    await runSmoke(ready, smokeData ?? tmpdir());
    await smokeWindow(ready);
    console.log("SMOKE OK");
    await supervisor.stop();
    if (smokeData) rmSync(smokeData, { recursive: true, force: true, maxRetries: 5 });
    app.exit(0);
  } catch (error) {
    console.error(`SMOKE FAILED: ${error instanceof Error ? error.message : String(error)}`);
    await supervisor.stop();
    app.exit(1);
  }
}

function createWindow() {
  const bounds = settings.bounds;
  window = new BrowserWindow({
    width: bounds?.width ?? 1280,
    height: bounds?.height ?? 820,
    ...(bounds ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: "#0f1115",
    title: "CodeForge",
    // On macOS the page fills the window and the window buttons sit in its top bar, which the
    // page makes draggable (the renderer leaves room for them).
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 14 } }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
    },
  });
  if (settings.maximized) window.maximize();
  if (!smoke) window.once("ready-to-show", () => window?.show());
  const remember = () => {
    if (!window || window.isMinimized()) return;
    settings = {
      ...settings,
      maximized: window.isMaximized(),
      ...(window.isMaximized() ? {} : { bounds: window.getBounds() }),
    };
    writeSettings(settings);
  };
  window.on("resize", remember);
  window.on("move", remember);
  // In full screen macOS hides the window buttons, so the top bar no longer needs their room.
  window.on("enter-full-screen", () => window?.webContents.send("cf:fullScreen", true));
  window.on("leave-full-screen", () => window?.webContents.send("cf:fullScreen", false));
  window.on("closed", () => {
    window = null;
  });

  // Navigation stays on the server's own origin; links open in the system browser (11).
  const contents = window.webContents;
  contents.on("will-navigate", (event, url) => {
    const allowed = supervisor.current && url.startsWith(supervisor.current.url);
    if (!allowed && !url.startsWith("file:")) {
      event.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    }
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  // A renderer that keeps crashing is reloaded with backoff, then shows the error screen.
  let renderCrashes = 0;
  contents.on("render-process-gone", (_event, details) => {
    renderCrashes += 1;
    if (renderCrashes > 3) {
      void window?.loadFile(path.join(__dirname, "..", "static", "error.html"), {
        query: { reason: `The window crashed (${details.reason}).`, fatal: "true" },
      });
      return;
    }
    setTimeout(() => contents.reload(), 1000 * renderCrashes);
  });
  void window.loadFile(path.join(__dirname, "..", "static", "splash.html"));
}

/** The server's logs live in its data directory, which it reports when ready. */
function openLogs() {
  const dir = supervisor.current?.dataDir ?? lastDataDir;
  if (dir) void shell.openPath(path.join(dir, "logs"));
}
let lastDataDir: string | null = null;

function focusWindow() {
  if (!window) createWindow();
  // Focus alone does not bring back an app hidden with Cmd+H.
  if (process.platform === "darwin") app.show();
  if (window?.isMinimized()) window.restore();
  window?.focus();
}

function openLink(pathName: string) {
  focusWindow();
  if (supervisor.current) window?.webContents.send("cf:deepLink", pathName);
  else pendingLink = pathName;
}

function toggleRemoteAccess() {
  if (!settings.remoteAccess) {
    const choice = dialog.showMessageBoxSync({
      type: "warning",
      buttons: ["Allow remote access", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      title: "Allow remote access?",
      message: "Let paired devices on your network reach CodeForge?",
      detail:
        "The server will listen on your network over plain HTTP. Only devices you pair can use it, but anyone on the network can see the traffic. Use this on networks you trust. You can turn it off again here.",
    });
    if (choice !== 0) return;
  }
  settings = { ...settings, remoteAccess: !settings.remoteAccess };
  writeSettings(settings);
  app.relaunch();
  app.quit();
}

/** A small rounded square in the brand color, drawn here so no image file has to ship. */
function trayIcon() {
  const size = 32;
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = Math.max(0, Math.abs(x - 15.5) - 9.5);
      const dy = Math.max(0, Math.abs(y - 15.5) - 9.5);
      const inside = dx * dx + dy * dy <= 36;
      const i = (y * size + x) * 4;
      // BGRA
      pixels[i] = 0xff;
      pixels[i + 1] = 0x8c;
      pixels[i + 2] = 0x7c;
      pixels[i + 3] = inside ? 0xff : 0;
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size }).resize({ width: 16 });
}

let tray: Tray | null = null;
/** The tray: open the window, the server's switches, quit (11). */
function buildTray() {
  tray ??= new Tray(trayIcon());
  tray.setToolTip("CodeForge");
  tray.on("click", () => focusWindow());
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open CodeForge", click: () => focusWindow() },
      { type: "separator" },
      {
        label: "Allow remote access",
        type: "checkbox",
        checked: settings.remoteAccess,
        click: toggleRemoteAccess,
      },
      {
        label: "Restart server",
        click: () => {
          void window?.loadFile(path.join(__dirname, "..", "static", "splash.html"));
          supervisor.restart();
        },
      },
      { label: "Open logs folder", click: () => openLogs() },
      { type: "separator" },
      { role: "quit" },
    ]),
  );
}

function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "CodeForge",
        submenu: [
          {
            label: "Allow remote access",
            type: "checkbox",
            checked: settings.remoteAccess,
            click: toggleRemoteAccess,
          },
          {
            label: "Restart server",
            click: () => {
              void window?.loadFile(path.join(__dirname, "..", "static", "splash.html"));
              supervisor.restart();
            },
          },
          {
            label: "Open logs folder",
            click: () => openLogs(),
          },
          { type: "separator" },
          // macOS has no Cmd+H of its own: the shortcut works only through these menu items.
          ...(process.platform === "darwin"
            ? [
                { role: "hide" as const },
                { role: "hideOthers" as const },
                { role: "unhide" as const },
                { type: "separator" as const },
              ]
            : []),
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
}

// Single instance: a second launch focuses the first and hands over its deep link (11).
if (!smoke && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (!smoke) {
    if (app.isPackaged) app.setAsDefaultProtocolClient(PROTOCOL);
    else
      app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [
        path.resolve(process.argv[1] ?? "."),
      ]);
    pendingLink = linkPath(process.argv);
    app.on("second-instance", (_event, argv) => {
      const target = linkPath(argv);
      if (target) openLink(target);
      else focusWindow();
    });
    app.on("open-url", (event, url) => {
      event.preventDefault();
      openLink(linkPath([url]) ?? "/");
    });
  }

  app.whenReady().then(async () => {
    settings = readSettings();
    if (!smoke) childPath = await shellPath();
    supervisor = makeSupervisor(await serverPort());
    ipcMain.handle("cf:getToken", () => supervisor.current?.token ?? null);
    if (smoke) {
      supervisor.start();
      return;
    }
    // Permissions are denied by default and granted per feature: notifications only (11).
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(permission === "notifications" || permission === "clipboard-sanitized-write");
    });
    ipcMain.on("cf:notify", (_event, input: unknown) => {
      const n = input as { title?: unknown; body?: unknown; path?: unknown };
      if (typeof n.title !== "string" || typeof n.body !== "string" || typeof n.path !== "string")
        return;
      if (!Notification.isSupported()) return;
      const note = new Notification({ title: n.title.slice(0, 200), body: n.body.slice(0, 500) });
      const target = n.path;
      note.on("click", () => openLink(target));
      note.show();
    });
    // The system folder picker, for a project's folder: the shell's server runs on this machine,
    // so a folder picked here is one the server can open.
    ipcMain.handle("cf:pickFolder", async () => {
      const options: Electron.OpenDialogOptions = {
        properties: ["openDirectory", "createDirectory"],
      };
      const result = window
        ? await dialog.showOpenDialog(window, options)
        : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    });
    ipcMain.on("cf:restartServer", () => supervisor.restart());
    ipcMain.on("cf:openLogs", () => openLogs());
    buildMenu();
    buildTray();
    createWindow();
    supervisor.start();
  });

  app.on("before-quit", (event) => {
    if (quitting || smoke) return;
    // Ask the server to shut down gracefully first, then quit for real.
    event.preventDefault();
    quitting = true;
    void supervisor.stop().then(() => app.quit());
  });
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("activate", () => {
    if (!window && !smoke) createWindow();
  });
}
