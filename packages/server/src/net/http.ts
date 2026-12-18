import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createTlsServer } from "node:https";
import path from "node:path";
import {
  type HistoryPage,
  HistoryPageParams,
  RedeemPairing,
  type ServerInfo,
} from "@codeforge/contracts";
import type { Logger } from "@codeforge/shared";
import { WebSocketServer } from "ws";
import type { AccountIcons } from "../accountIcons.ts";
import { ACCOUNT_ICON_LARGEST } from "../accountIcons.ts";
import type { AgentImages } from "../agentImages.ts";
import type { Attachments } from "../attachments.ts";
import { type Auth, AuthError, type DeviceContext } from "../auth/auth.ts";
import type { Pages } from "../pages.ts";
import type { ReplyImages } from "../replyImages.ts";
import {
  THEME_FONT_LARGEST,
  THEME_IMAGE_LARGEST,
  type ThemeFonts,
  type ThemeImages,
} from "../themeFonts.ts";
import type { Socket } from "./connection.ts";

export interface HttpDeps {
  serverInfo: ServerInfo;
  logger: Logger;
  /** Built web client to serve (headless mode); null when a dev server serves it. */
  webDir: string | null;
  /** Browser origins allowed to open the WebSocket, besides the server's own. */
  extraOrigins: readonly string[];
  /** Addresses that forward to this server (Tailscale Serve, M8), as last seen. */
  forwardedOrigins?: () => readonly string[];
  auth: Auth;
  attachments?: Attachments;
  accountIcons?: AccountIcons;
  /** The fonts themes carry (decision 371). */
  themeFonts?: Pick<ThemeFonts, "save" | "serve">;
  /** The images themes carry (decision 375). */
  themeImages?: Pick<ThemeImages, "save" | "serve">;
  /** Copies of the images agents reported (decision 329). */
  agentImages?: Pick<AgentImages, "serve">;
  replyImages?: Pick<ReplyImages, "serve">;
  pages?: Pick<Pages, "serve">;
  /** Serve HTTPS (and WSS) with this certificate and key (08, transport security). */
  tls?: { cert: Buffer; key: Buffer } | undefined;
  /** Older runs of a thread, a bounded page at a time (08: history pages over HTTP). */
  history?: (params: HistoryPageParams) => HistoryPage | null;
  onConnection(
    socket: Socket,
    device: DeviceContext,
  ): { receive(text: string): void; closed(): void };
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const STATUS: Partial<Record<string, number>> = {
  unauthenticated: 401,
  rate_limited: 429,
  pairing_invalid: 400,
  pairing_expired: 410,
  validation_failed: 400,
  payload_too_large: 413,
  attachment_type_unsupported: 415,
  permission_denied: 403,
};

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

async function readBytes(req: IncomingMessage, limit: number): Promise<Buffer> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new AuthError("payload_too_large", "Request too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: IncomingMessage, limit = 16 * 1024): Promise<unknown> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new AuthError("payload_too_large", "Request too large.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new AuthError("validation_failed", "That request was not valid.");
  }
}

const bearer = (req: IncomingMessage) => {
  const header = req.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice(7).trim() : undefined;
};

/**
 * The page's own origin (whichever address of this server served it), the loopback names, or a
 * listed one (the dev server). Requests without an Origin come from tools, not pages.
 */
function originAllowed(req: IncomingMessage, port: number, extra: readonly string[]): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  return (
    origin === `http://${req.headers.host ?? ""}` ||
    origin === `https://${req.headers.host ?? ""}` ||
    origin === `http://127.0.0.1:${port}` ||
    origin === `http://localhost:${port}` ||
    extra.includes(origin)
  );
}

async function serveStatic(webDir: string, urlPath: string, res: ServerResponse): Promise<boolean> {
  const decoded = decodeURIComponent(urlPath);
  const target = path.resolve(webDir, `.${path.posix.normalize(decoded)}`);
  if (target !== webDir && !target.startsWith(webDir + path.sep)) return false;
  let file = target;
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) {
    // Client-side routes fall back to the app shell; missing assets are 404s.
    if (path.extname(decoded)) return false;
    file = path.join(webDir, "index.html");
  }
  const body = await readFile(file).catch(() => null);
  if (!body) return false;
  res.writeHead(200, {
    "content-type": CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...(path.extname(file) === ".html"
      ? {
          "content-security-policy":
            "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-src http: https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        }
      : {}),
  });
  res.end(body);
  return true;
}

export function createHttpServer(deps: HttpDeps): Server {
  const { logger } = deps;
  const port = () => {
    const address = server.address();
    return typeof address === "object" && address ? address.port : 0;
  };
  const origins = () => [...deps.extraOrigins, ...(deps.forwardedOrigins?.() ?? [])];

  async function api(req: IncomingMessage, res: ServerResponse, pathname: string) {
    if (!originAllowed(req, port(), origins())) {
      json(res, 403, { code: "permission_denied", message: "Not allowed from this page." });
      return;
    }
    try {
      if (pathname === "/api/ticket") {
        // Browsers cannot set headers on a WebSocket upgrade: a short-lived ticket instead (08).
        const device = deps.auth.authenticate(bearer(req));
        if (!device) throw new AuthError("unauthenticated", "This device is not signed in.");
        json(res, 200, { ticket: deps.auth.issueTicket(device) });
        return;
      }
      if (pathname === "/api/attachments" && deps.attachments) {
        // An authenticated upload (run scope), streamed with its limits enforced as it arrives.
        const device = deps.auth.authenticate(bearer(req));
        if (!device) throw new AuthError("unauthenticated", "This device is not signed in.");
        if (!device.scopes.includes("run")) {
          throw new AuthError("permission_denied", "This device can't send files.");
        }
        const name = new URL(req.url ?? "/", "http://localhost").searchParams.get("name") ?? "";
        const mime =
          String(req.headers["content-type"] ?? "application/octet-stream").split(";")[0] ?? "";
        json(
          res,
          200,
          await deps.attachments.upload(req, { name, mime, deviceId: device.deviceId }),
        );
        return;
      }
      if (pathname === "/api/account-icons" && deps.accountIcons) {
        // An image for an account's mark: admins only, as editing an account is (decision 251).
        const device = deps.auth.authenticate(bearer(req));
        if (!device) throw new AuthError("unauthenticated", "This device is not signed in.");
        if (!device.scopes.includes("admin")) {
          throw new AuthError("permission_denied", "This device can't change accounts.");
        }
        const saved = await deps.accountIcons.save(await readBytes(req, ACCOUNT_ICON_LARGEST));
        if ("code" in saved) {
          json(res, STATUS[saved.code] ?? 400, {
            code: saved.code,
            message: "That image can't be used.",
          });
        } else json(res, 200, saved);
        return;
      }
      if (pathname === "/api/theme-fonts" && deps.themeFonts) {
        // A font for a theme being made in the editor: admins only, as installing one is (371).
        const device = deps.auth.authenticate(bearer(req));
        if (!device) throw new AuthError("unauthenticated", "This device is not signed in.");
        if (!device.scopes.includes("admin")) {
          throw new AuthError("permission_denied", "This device can't install themes.");
        }
        const saved = await deps.themeFonts.save(await readBytes(req, THEME_FONT_LARGEST));
        if ("problem" in saved) {
          json(res, 400, { code: "validation_failed", message: "That font can't be used." });
        } else json(res, 200, saved);
        return;
      }
      if (pathname === "/api/theme-images" && deps.themeImages) {
        // An image for a theme being made in the editor: admins only, as fonts are (375).
        const device = deps.auth.authenticate(bearer(req));
        if (!device) throw new AuthError("unauthenticated", "This device is not signed in.");
        if (!device.scopes.includes("admin")) {
          throw new AuthError("permission_denied", "This device can't install themes.");
        }
        const saved = await deps.themeImages.save(await readBytes(req, THEME_IMAGE_LARGEST));
        if ("problem" in saved) {
          json(res, 400, { code: "validation_failed", message: "That image can't be used." });
        } else json(res, 200, saved);
        return;
      }
      if (pathname === "/api/pair") {
        const body = RedeemPairing.safeParse(await readJson(req));
        if (!body.success) throw new AuthError("validation_failed", "That request was not valid.");
        const client = req.socket.remoteAddress ?? "unknown";
        json(res, 200, deps.auth.redeem(body.data.code, body.data.label, client));
        return;
      }
      json(res, 404, { code: "not_found", message: "Not found." });
    } catch (error) {
      if (error instanceof AuthError) {
        json(res, STATUS[error.code] ?? 400, { code: error.code, message: error.message });
        return;
      }
      throw error;
    }
  }

  /** A signed-in device with read access gets one bounded page of a thread's older runs. */
  async function historyPage(
    req: IncomingMessage,
    res: ServerResponse,
    threadId: string,
    query: URLSearchParams,
  ) {
    if (!originAllowed(req, port(), origins())) {
      json(res, 403, { code: "permission_denied", message: "Not allowed from this page." });
      return;
    }
    const device = deps.auth.authenticate(bearer(req));
    if (!device) {
      json(res, 401, { code: "unauthenticated", message: "This device is not signed in." });
      return;
    }
    if (!device.scopes.includes("read")) {
      json(res, 403, { code: "permission_denied", message: "This device can't read threads." });
      return;
    }
    const params = HistoryPageParams.safeParse({
      threadId,
      beforeOrdinal: Number(query.get("beforeOrdinal")),
      ...(query.has("limit") ? { limit: Number(query.get("limit")) } : {}),
    });
    if (!params.success) {
      json(res, 400, { code: "validation_failed", message: "That request was not valid." });
      return;
    }
    const page = deps.history?.(params.data) ?? null;
    if (!page) json(res, 404, { code: "not_found", message: "No such thread." });
    else json(res, 200, page);
  }

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    try {
      if (req.method === "GET" && url.pathname === "/health") {
        json(res, 200, { ok: true });
        return;
      }
      if (req.method === "GET" && url.pathname === "/api/server-info") {
        json(res, 200, deps.serverInfo);
        return;
      }
      const history = url.pathname.match(/^\/api\/threads\/(thr_[\w-]+)\/history$/);
      if (req.method === "GET" && history?.[1] && deps.history) {
        await historyPage(req, res, history[1], url.searchParams);
        return;
      }
      const download = url.pathname.match(/^\/api\/attachments\/(att_[\w-]+)$/);
      if (req.method === "GET" && download?.[1] && deps.attachments) {
        // Signed, short-lived and bound to this file's content: grants nothing else (07, 08).
        if (!(await deps.attachments.serve(download[1], url.searchParams, res))) {
          json(res, 404, { code: "not_found", message: "Not found." });
        }
        return;
      }
      const page = url.pathname.match(/^\/api\/pages\/([0-9a-f]{64})$/);
      if (req.method === "GET" && page?.[1] && deps.pages) {
        // Signed and short-lived; the page is served sandboxed, apart from the app (decision 238).
        if (!(await deps.pages.serve(page[1], url.searchParams, res))) {
          json(res, 404, { code: "not_found", message: "Not found." });
        }
        return;
      }
      const icon = url.pathname.match(/^\/api\/account-icons\/([0-9a-f]{64}\.\w+)$/);
      if (req.method === "GET" && icon?.[1] && deps.accountIcons) {
        // Named by its content: only someone who has the image knows its address (decision 251).
        if (!(await deps.accountIcons.serve(icon[1], res))) {
          json(res, 404, { code: "not_found", message: "Not found." });
        }
        return;
      }
      const font = url.pathname.match(/^\/api\/theme-fonts\/([0-9a-f]{64}\.\w+)$/);
      if (req.method === "GET" && font?.[1] && deps.themeFonts) {
        // Named by its content, like an account's image: the address is the only key (371).
        if (!(await deps.themeFonts.serve(font[1], res))) {
          json(res, 404, { code: "not_found", message: "Not found." });
        }
        return;
      }
      const art = url.pathname.match(/^\/api\/theme-images\/([0-9a-f]{64}\.\w+)$/);
      if (req.method === "GET" && art?.[1] && deps.themeImages) {
        // Named by its content, as a theme's fonts are: the address is the only key (375).
        if (!(await deps.themeImages.serve(art[1], res))) {
          json(res, 404, { code: "not_found", message: "Not found." });
        }
        return;
      }
      const kept = url.pathname.match(/^\/api\/agent-images\/([0-9a-f]{64}\.\w+)$/);
      if (req.method === "GET" && kept?.[1] && deps.agentImages) {
        // Signed, short-lived and bound to this one image: grants nothing else (decision 329).
        if (!(await deps.agentImages.serve(kept[1], url.searchParams, res))) {
          json(res, 404, { code: "not_found", message: "Not found." });
        }
        return;
      }
      const image = url.pathname.match(/^\/api\/reply-images\/([\w-]+)$/);
      if (req.method === "GET" && image?.[1] && deps.replyImages) {
        // A random, short-lived address for one image file: grants nothing else (decision 237).
        if (!(await deps.replyImages.serve(image[1], res))) {
          json(res, 404, { code: "not_found", message: "Not found." });
        }
        return;
      }
      if (req.method === "POST" && url.pathname.startsWith("/api/")) {
        await api(req, res, url.pathname);
        return;
      }
      if (
        req.method === "GET" &&
        deps.webDir &&
        (await serveStatic(deps.webDir, url.pathname, res))
      ) {
        return;
      }
      json(res, 404, { code: "not_found", message: "Not found." });
    } catch (error) {
      logger.error("http request failed", { path: url.pathname, error });
      if (!res.headersSent) json(res, 500, { code: "internal", message: "Something went wrong." });
    }
  };
  // The https server has the same request, upgrade and close API as the plain one.
  const server = (
    deps.tls
      ? createTlsServer({ cert: deps.tls.cert, key: deps.tls.key }, handler)
      : createServer(handler)
  ) as Server;

  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    // Browsers always send Origin; a page on another site must never drive this server.
    if (!originAllowed(req, port(), origins())) {
      logger.warn("websocket origin rejected", { origin: req.headers.origin });
      socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
      socket.destroy();
      return;
    }
    // A single-use ticket bound to a device; tokens never travel in URLs (08).
    const device = deps.auth.consumeTicket(url.searchParams.get("ticket"));
    if (!device) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const connection = deps.onConnection(
        {
          send: (text) => ws.send(text),
          close: (code, reason) => ws.close(code, reason),
          get bufferedAmount() {
            return ws.bufferedAmount;
          },
        },
        device,
      );
      ws.on("message", (data) => connection.receive(data.toString()));
      ws.on("close", () => connection.closed());
      ws.on("error", (error) => logger.warn("websocket error", { error }));
    });
  });
  server.on("close", () => wss.close());
  return server;
}
