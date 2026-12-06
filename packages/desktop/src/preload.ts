import { contextBridge, ipcRenderer } from "electron";

/**
 * The renderer's only window into the shell (11): a small typed API. The renderer talks to the
 * server exactly as a browser does; the shell only lends this computer's token and native bits.
 */
contextBridge.exposeInMainWorld("codeforgeDesktop", {
  getToken: (): Promise<string | null> => ipcRenderer.invoke("cf:getToken"),
  notify: (input: { title: string; body: string; path: string }) => {
    if (typeof input?.title !== "string" || typeof input.body !== "string") return;
    ipcRenderer.send("cf:notify", {
      title: input.title,
      body: input.body,
      path: String(input.path),
    });
  },
  onDeepLink: (listener: (path: string) => void) => {
    const handler = (_event: unknown, path: unknown) => {
      if (typeof path === "string") listener(path);
    };
    ipcRenderer.on("cf:deepLink", handler);
    return () => ipcRenderer.removeListener("cf:deepLink", handler);
  },
  /** The window buttons sit inside the page's top bar (macOS), so it leaves room for them. */
  insetTitleBar: process.platform === "darwin",
  onFullScreen: (listener: (fullScreen: boolean) => void) => {
    const handler = (_event: unknown, fullScreen: unknown) => listener(fullScreen === true);
    ipcRenderer.on("cf:fullScreen", handler);
    return () => ipcRenderer.removeListener("cf:fullScreen", handler);
  },
  /** The system folder picker; null when the user cancels. */
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke("cf:pickFolder"),
  restartServer: () => ipcRenderer.send("cf:restartServer"),
  openLogs: () => ipcRenderer.send("cf:openLogs"),
});
