import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  ArtifactFormat,
  type ArtifactId,
  BUILTIN_THEME_IDS,
  CustomModuleId,
  CustomModuleView,
  MODULE_DEFAULT_MIN,
  MODULE_DEFAULT_SIZE,
  MODULE_ICONS,
  MODULE_POWERS,
  MODULE_READS,
  ModuleIconName,
  ModulePower,
  ModuleRead,
  type ThemeView,
  type ThreadId,
  ThreadRename,
  ThreadSetPreview,
  type ThreadView,
} from "@codeforge/contracts";
import type { Engine, ToolServer } from "@codeforge/core";
import type { IdGenerator, Logger } from "@codeforge/shared";
import { type ArtifactItem, artifactsOf, nextVersion } from "./artifacts.ts";
import { MODULE_GUIDE } from "./moduleGuide.ts";
import type { Pages } from "./pages.ts";
import { readThemeFile } from "./themeFile.ts";
import type { ThemeFonts, ThemeImages } from "./themeFonts.ts";
import { THEME_GUIDE } from "./themeGuide.ts";

/**
 * CodeForge's own tools for agents (M8): a small MCP server over streamable HTTP, stateless and
 * JSON only. It listens on this computer's loopback, apart from the app's own server, so it works
 * whatever address or TLS the app uses. A bearer token per thread decides which thread a call acts
 * on; a token grants nothing else.
 */

const SERVER_NAME = "codeforge";
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
// A page is at most 384 KB of HTML (`PAGE_LIMIT`); JSON escaping adds to that.
const BODY_LIMIT = 512 * 1024;
const BUILTIN_THEMES: readonly string[] = BUILTIN_THEME_IDS;

/**
 * Sent once at `initialize`; kept short because agents pay for it on every turn (12). The second
 * sentence gets shell commands a Run button: only a one-line block tagged with a shell has one
 * (decisions 305, 308, `web/src/components/shellRun.ts`).
 */
export const INSTRUCTIONS =
  "Tools for the CodeForge thread this session works in. Put a command for the user to run alone on one line in a ```bash block: the app gives it a Run button, and its output comes back to you. While you work, write to the user only when a major part starts, the plan changes or something slow begins, not before each step.";

const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

/** The tool list agents see. Its size is budgeted (12): growth needs a reviewed bump. */
export const TOOLS = [
  {
    name: "open_preview",
    description:
      "Show a web page in this thread's preview panel, such as a dev server you started.",
    inputSchema: object({ url: { type: "string", description: "http:// or https:// address" } }, [
      "url",
    ]),
  },
  {
    name: "rename_thread",
    description: "Rename this thread.",
    inputSchema: object({ title: { type: "string" } }, ["title"]),
  },
  {
    name: "set_theme",
    description:
      "Suggest an app theme; the user applies it with one click. An id (system, light, dark, cyber or an installed one), a new theme as JSON (installed first), or help for its format.",
    inputSchema: object({ theme: { type: "string" } }, ["theme"]),
  },
  {
    name: "show_page",
    description:
      "Show a small HTML page inline in this thread: a chart, diagram or demo. One self-contained document; https scripts and styles load, fetch does not. Theme colours are CSS variables: --bg, --card, --card-border, --text, --text-muted, --accent. Sized to its content: no vh units.",
    inputSchema: object({ html: { type: "string" }, title: { type: "string" } }, ["html"]),
  },
  {
    name: "save_artifact",
    description:
      "Make a web page, document or spreadsheet the user reads beside the chat and can keep. With id, a new version of it. html: a whole page, as for show_page but full size. csv: cells may be formulas (=SUM(B2:B9)); for several sheets put a line === Name === before each.",
    inputSchema: object(
      {
        title: { type: "string" },
        format: { enum: ["html", "markdown", "csv"] },
        content: { type: "string" },
        id: { type: "string" },
      },
      ["title", "format", "content"],
    ),
  },
  {
    name: "get_artifact",
    description: "This thread's artifacts; with id, its latest content.",
    inputSchema: object({ id: { type: "string" } }, []),
  },
  {
    name: "save_module",
    description: "Save a board module, an HTML page for the user's board. Read get_module first.",
    inputSchema: object(
      {
        name: { type: "string" },
        html: { type: "string" },
        id: { type: "string" },
        icon: { type: "string" },
        w: { type: "integer" },
        h: { type: "integer" },
        uses: { type: "array", items: { type: "string" } },
      },
      ["name", "html"],
    ),
  },
  {
    name: "get_module",
    description: "How to write a board module, and the list; with id, its HTML.",
    inputSchema: object({ id: { type: "string" } }, []),
  },
  {
    name: "start_thread",
    description:
      "Start a new thread for a separate piece of work: its own worktree, this account and model, the prompt as its first message. Ask the user first whether to work here or in new threads. The prompt must stand alone.",
    inputSchema: object({ title: { type: "string" }, prompt: { type: "string" } }, [
      "title",
      "prompt",
    ]),
  },
] as const;

/** At most this many threads an agent starts from one thread in `SPAWN_WINDOW` (decision 381). */
export const SPAWN_LIMIT = 5;
const SPAWN_WINDOW = 10 * 60_000;

type ToolName = (typeof TOOLS)[number]["name"];

export interface AgentToolsDeps {
  engine: Engine;
  ids: IdGenerator;
  logger: Logger;
  themes(): ThemeView[];
  /** Where fonts carried by themes agents write are kept (decision 371). */
  themeFonts: ThemeFonts;
  /** Where images carried by themes agents write are kept (decision 375). */
  themeImages?: ThemeImages;
  /** Board modules agents made (decision 319). */
  modules(): CustomModuleView[];
  module(id: CustomModuleId): CustomModuleView | null;
  /** Where a page an agent shows, or a module's page, is kept (decisions 238, 319). */
  pages: Pick<Pages, "save" | "read">;
  /** The versions of the thread's artifacts (decision 360). */
  artifactItems(threadId: ThreadId): ArtifactItem[];
  /** A thread, to tell one an agent started (which cannot start more) from the user's own. */
  thread(threadId: ThreadId): ThreadView | null;
  now?(): number;
}

export interface AgentTools {
  /** Starts listening on loopback; until then (or if that fails) threads get no tools. */
  listen(): Promise<void>;
  forThread(threadId: ThreadId): ToolServer | null;
  close(): Promise<void>;
}

type JsonRpcId = string | number;
interface Outcome {
  text: string;
  error?: boolean;
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function createAgentTools(deps: AgentToolsDeps): AgentTools {
  const tokens = new Map<string, ThreadId>();
  const byThread = new Map<ThreadId, string>();
  let port = 0;

  const submit = (
    schema: typeof ThreadSetPreview | typeof ThreadRename,
    command: unknown,
  ): Outcome | null => {
    const parsed = schema.safeParse(command);
    if (!parsed.success) {
      return { text: parsed.error.issues[0]?.message ?? "That was not valid.", error: true };
    }
    const result = deps.engine.submit(deps.ids.next("command"), parsed.data);
    return result.status === "rejected" ? { text: result.error.message, error: true } : null;
  };

  const now = () => deps.now?.() ?? Date.now();
  const refuse = (text: string): Outcome => ({ text, error: true });

  /** The tools a thread gets: one an agent started cannot start threads (decision 381). */
  const toolsOf = (threadId: ThreadId) =>
    deps.thread(threadId)?.parentThreadId ? TOOLS.filter((t) => t.name !== "start_thread") : TOOLS;

  const spawned = new Map<ThreadId, number[]>();
  const startThread = (threadId: ThreadId, args: Record<string, unknown>): Outcome => {
    const at = now();
    const recent = (spawned.get(threadId) ?? []).filter((t) => at - t < SPAWN_WINDOW);
    if (recent.length >= SPAWN_LIMIT) {
      return refuse(`At most ${SPAWN_LIMIT} new threads in ten minutes. Do the rest here.`);
    }
    const title = typeof args.title === "string" ? args.title : "";
    const prompt = typeof args.prompt === "string" ? args.prompt : "";
    const result = deps.engine.submit(deps.ids.next("command"), {
      type: "thread.spawn",
      payload: { parentThreadId: threadId, title, prompt },
    });
    if (result.status === "rejected") return refuse(result.error.message);
    spawned.set(threadId, [...recent, at]);
    const id = result.createdIds?.[0];
    return {
      text: `Started thread ${id ?? ""} "${title.trim()}"; it works on its own and the user sees it under this one.`,
    };
  };

  /** A saved module named by the agent, or null for no id; a string is the agent's mistake. */
  const savedModule = (id: unknown): CustomModuleView | null | string => {
    if (id === undefined) return null;
    const parsed = CustomModuleId.safeParse(id);
    const module = parsed.success ? deps.module(parsed.data) : null;
    return module ?? `No module ${String(id)}. Leave out id to make a new one.`;
  };

  const saveModule = async (
    threadId: ThreadId,
    args: Record<string, unknown>,
  ): Promise<Outcome> => {
    const saved = savedModule(args.id);
    if (typeof saved === "string") return refuse(saved);
    const icon = args.icon ?? saved?.icon ?? "box";
    if (!ModuleIconName.safeParse(icon).success) {
      return refuse(`No icon "${String(icon)}". Icons: ${MODULE_ICONS.join(", ")}.`);
    }
    // One list of reads and powers (decision 323); `reads`, from decision 319, still works.
    const uses = args.uses ?? args.reads ?? (saved ? [...saved.reads, ...saved.powers] : []);
    const known = [...MODULE_READS, ...MODULE_POWERS].join(", ");
    if (!Array.isArray(uses)) return refuse(`uses is a list of: ${known}.`);
    const unknown = uses.find(
      (u) => !ModuleRead.safeParse(u).success && !ModulePower.safeParse(u).success,
    );
    if (unknown !== undefined) return refuse(`No "${String(unknown)}". Uses: ${known}.`);
    const reads = uses.filter((u): u is ModuleRead => ModuleRead.safeParse(u).success);
    const powers = uses.filter((u): u is ModulePower => ModulePower.safeParse(u).success);
    const base = saved?.size ?? MODULE_DEFAULT_SIZE;
    const size = { w: args.w ?? base.w, h: args.h ?? base.h };
    const cells = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 12;
    if (!cells(size.w) || !cells(size.h)) {
      return refuse("w and h are whole numbers of cells on a 12 × 12 board, 1 to 12.");
    }
    const w = size.w as number;
    const h = size.h as number;
    const name = typeof args.name === "string" ? args.name.trim() : "";
    if (name === "" || name.length > 60) return refuse("A module's name is 1 to 60 characters.");
    let page: string;
    try {
      page = (await deps.pages.save(typeof args.html === "string" ? args.html : "")).page;
    } catch (error) {
      return refuse(error instanceof Error ? error.message : "That page could not be kept.");
    }
    const at = now();
    const module = CustomModuleView.safeParse({
      id: saved?.id ?? deps.ids.next("module"),
      name,
      icon,
      size: { w, h },
      min: { w: Math.min(MODULE_DEFAULT_MIN.w, w), h: Math.min(MODULE_DEFAULT_MIN.h, h) },
      page,
      reads: [...new Set(reads)],
      powers: [...new Set(powers)],
      // The server keeps what the user switched off (decision 323).
      off: saved?.off ?? [],
      threadId,
      createdAt: saved?.createdAt ?? at,
      updatedAt: at,
    });
    if (!module.success) return refuse(module.error.issues[0]?.message ?? "That was not valid.");
    const result = deps.engine.submit(deps.ids.next("command"), {
      type: "module.save",
      payload: { module: module.data },
    });
    if (result.status === "rejected") return refuse(result.error.message);
    const off = deps.module(module.data.id)?.off ?? [];
    const waiting =
      off.length > 0
        ? ` Its ${off.join(", ")} power${off.length > 1 ? "s are" : " is"} off until the user switches ${off.length > 1 ? "them" : "it"} on in Arrange → Your modules; tell them.`
        : "";
    return { text: `Saved module ${module.data.id}. It is in the board's module list.${waiting}` };
  };

  const getModule = async (args: Record<string, unknown>): Promise<Outcome> => {
    const saved = savedModule(args.id);
    if (typeof saved === "string") return refuse(saved);
    if (saved) {
      const html = await deps.pages.read(saved.page);
      return { text: `${JSON.stringify(saved)}\n\nHTML:\n${html ?? "(no longer kept)"}` };
    }
    const list = deps.modules();
    const lines = list.map(
      (m) =>
        `- ${m.id} ${m.name} (icon ${m.icon}; uses: ${[...m.reads, ...m.powers].join(", ") || "none"}${m.off.length > 0 ? `; off: ${m.off.join(", ")}` : ""})`,
    );
    return {
      text: `${MODULE_GUIDE}\n\n${lines.length > 0 ? `Saved modules:\n${lines.join("\n")}` : "No modules saved yet."}`,
    };
  };

  /**
   * Installs a theme an agent wrote as JSON (decision 368): its id, or what was wrong with it.
   * The id comes from the name, so saving the same name again replaces it.
   */
  const installTheme = async (json: string): Promise<Outcome | string> => {
    const parsed = await readThemeFile(json, {
      store: deps.themeFonts,
      ...(deps.themeImages ? { images: deps.themeImages } : {}),
    });
    if (!parsed.ok)
      return refuse(`${parsed.problem.replace(/\.$/, "")}. Pass help for the format.`);
    const result = deps.engine.submit(deps.ids.next("command"), {
      type: "theme.install",
      payload: { theme: parsed.theme },
    });
    if (result.status === "rejected") return refuse(result.error.message);
    return parsed.theme.id;
  };

  /** Stores a page and puts it in the thread's current turn; null when that worked. */
  const showPage = async (
    threadId: ThreadId,
    content: string,
    title: string,
    artifact: { artifact?: ArtifactId; version?: number; format?: ArtifactFormat } = {},
  ): Promise<Outcome | null> => {
    let saved: Awaited<ReturnType<Pages["save"]>>;
    try {
      saved = await deps.pages.save(content);
    } catch (error) {
      return refuse(error instanceof Error ? error.message : "That page could not be kept.");
    }
    const result = deps.engine.submit(deps.ids.next("command"), {
      type: "thread.page",
      payload: { threadId, ...saved, title: title.trim().slice(0, 120), ...artifact },
    });
    if (result.status === "rejected") return refuse(result.error.message);
    // A command that recorded nothing was dropped: the thread has no run to show it in.
    return result.lastSequence === undefined
      ? refuse("There is no turn to show the page in.")
      : null;
  };

  const saveArtifact = async (
    threadId: ThreadId,
    args: Record<string, unknown>,
  ): Promise<Outcome> => {
    const title = typeof args.title === "string" ? args.title.trim() : "";
    if (title === "") return refuse("An artifact needs a title.");
    const format = ArtifactFormat.safeParse(args.format);
    if (!format.success) return refuse("format is html, markdown or csv.");
    const items = deps.artifactItems(threadId);
    const old = artifactsOf(items).find((a) => a.id === args.id);
    if (args.id !== undefined && !old) {
      return refuse(`No artifact ${String(args.id)} in this thread. Leave out id to make one.`);
    }
    const id = old?.id ?? deps.ids.next("artifact");
    const version = old ? nextVersion(items, id) : 1;
    const content = typeof args.content === "string" ? args.content : "";
    const problem = await showPage(threadId, content, title, {
      artifact: id,
      version,
      format: format.data,
    });
    return (
      problem ?? { text: `Saved ${id}, version ${version}. The user sees it beside the chat.` }
    );
  };

  const getArtifact = async (
    threadId: ThreadId,
    args: Record<string, unknown>,
  ): Promise<Outcome> => {
    const artifacts = artifactsOf(deps.artifactItems(threadId));
    if (args.id === undefined) {
      const lines = artifacts.map(
        (a) => `- ${a.id} ${a.title} (${a.format}, version ${a.versions.at(-1)?.version})`,
      );
      return { text: lines.length > 0 ? lines.join("\n") : "No artifacts in this thread yet." };
    }
    const page = artifacts.find((a) => a.id === args.id)?.versions.at(-1)?.page;
    if (!page) return refuse(`No artifact ${String(args.id)} in this thread.`);
    return { text: (await deps.pages.read(page)) ?? "(no longer kept)" };
  };

  const call = async (
    threadId: ThreadId,
    name: ToolName,
    args: Record<string, unknown>,
  ): Promise<Outcome> => {
    const text = (key: string) => (typeof args[key] === "string" ? args[key] : "");
    switch (name) {
      case "open_preview":
        return (
          submit(ThreadSetPreview, {
            type: "thread.setPreview",
            payload: { threadId, url: text("url") },
          }) ?? {
            text: "The preview panel shows it now.",
          }
        );
      case "rename_thread":
        return (
          submit(ThreadRename, {
            type: "thread.rename",
            payload: { threadId, title: text("title") },
          }) ?? {
            text: "Renamed.",
          }
        );
      case "set_theme": {
        let id = text("theme").trim();
        if (id === "help") return { text: THEME_GUIDE };
        if (id.startsWith("{")) {
          const saved = await installTheme(id);
          if (typeof saved !== "string") return saved;
          id = saved;
        }
        const installed = deps.themes();
        const known = BUILTIN_THEMES.includes(id) || installed.some((t) => t.id === id);
        if (!known) {
          const all = [...BUILTIN_THEMES, ...installed.map((t) => t.id)].join(", ");
          return { text: `No theme "${id}". Themes: ${all}.`, error: true };
        }
        const name = installed.find((t) => t.id === id)?.name ?? id;
        const result = deps.engine.submit(deps.ids.next("command"), {
          type: "thread.notice",
          payload: {
            threadId,
            level: "info",
            code: "theme_suggested",
            textKey: "notice.themeSuggested",
            params: { theme: name, themeId: id },
            action: "apply-theme",
          },
        });
        if (result.status === "rejected") return { text: result.error.message, error: true };
        return { text: "Suggested; the user can apply it from the thread." };
      }
      case "show_page": {
        const problem = await showPage(threadId, text("html"), text("title"));
        return problem ?? { text: "The page is shown in the thread." };
      }
      case "save_artifact":
        return saveArtifact(threadId, args);
      case "get_artifact":
        return getArtifact(threadId, args);
      case "save_module":
        return saveModule(threadId, args);
      case "get_module":
        return getModule(args);
      case "start_thread":
        return startThread(threadId, args);
    }
  };

  /** One JSON-RPC message in, its response out (null for a notification). */
  const answer = async (threadId: ThreadId, message: Record<string, unknown>): Promise<unknown> => {
    const id = message.id as JsonRpcId | undefined;
    if (id === undefined || id === null) return null;
    const reply = (result: unknown) => ({ jsonrpc: "2.0", id, result });
    const fail = (code: number, text: string) => ({
      jsonrpc: "2.0",
      id,
      error: { code, message: text },
    });
    const params = (
      typeof message.params === "object" && message.params ? message.params : {}
    ) as Record<string, unknown>;
    switch (message.method) {
      case "initialize": {
        const asked = String(params.protocolVersion ?? "");
        return reply({
          protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: SERVER_NAME, version: "1" },
          instructions: INSTRUCTIONS,
        });
      }
      case "ping":
        return reply({});
      case "tools/list":
        return reply({ tools: toolsOf(threadId) });
      case "tools/call": {
        const tool = toolsOf(threadId).find((t) => t.name === params.name);
        if (!tool) return fail(-32602, `Unknown tool: ${String(params.name)}`);
        const args = (
          typeof params.arguments === "object" && params.arguments ? params.arguments : {}
        ) as Record<string, unknown>;
        const outcome = await call(threadId, tool.name, args);
        deps.logger.info("agent tool called", { threadId, tool: tool.name, ok: !outcome.error });
        return reply({
          content: [{ type: "text", text: outcome.text }],
          ...(outcome.error ? { isError: true } : {}),
        });
      }
      default:
        return fail(-32601, `Method not found: ${String(message.method)}`);
    }
  };

  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    // Loopback callers only, and never a web page: pages send Origin, agents do not (MCP,
    // security: DNS rebinding).
    const host = String(req.headers.host ?? "");
    if (
      !LOOPBACK.has(req.socket.remoteAddress ?? "") ||
      req.headers.origin !== undefined ||
      (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`)
    ) {
      send(res, 403, { error: "forbidden" });
      return;
    }
    if (new URL(req.url ?? "/", "http://localhost").pathname !== "/mcp") {
      send(res, 404, { error: "not found" });
      return;
    }
    const auth = String(req.headers.authorization ?? "");
    const threadId = auth.startsWith("Bearer ") ? tokens.get(auth.slice(7).trim()) : undefined;
    if (!threadId) {
      send(res, 401, { error: "unauthorized" });
      return;
    }
    // Stateless: no event stream to open and no session to end.
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST" }).end();
      return;
    }
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > BODY_LIMIT) {
        send(res, 413, { error: "too large" });
        return;
      }
      chunks.push(chunk);
    }
    let message: unknown;
    try {
      message = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      send(res, 400, {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid request" },
      });
      return;
    }
    const response = await answer(threadId, message as Record<string, unknown>);
    if (response === null) res.writeHead(202).end();
    else send(res, 200, response);
  };

  let server: Server | null = null;

  return {
    async listen() {
      const created = createServer((req, res) => {
        handle(req, res).catch((error) => {
          deps.logger.error("agent tool request failed", { error });
          if (!res.headersSent) send(res, 500, { error: "internal" });
        });
      });
      await new Promise<void>((resolve, reject) => {
        created.once("error", reject);
        created.listen(0, "127.0.0.1", () => resolve());
      });
      server = created;
      port = (created.address() as AddressInfo).port;
    },
    forThread(threadId) {
      if (!server) return null;
      let token = byThread.get(threadId);
      if (!token) {
        token = randomBytes(24).toString("base64url");
        byThread.set(threadId, token);
        tokens.set(token, threadId);
      }
      return {
        name: SERVER_NAME,
        url: `http://127.0.0.1:${port}/mcp`,
        headers: { Authorization: `Bearer ${token}` },
        tools: toolsOf(threadId).map((t) => t.name),
      };
    },
    async close() {
      const open = server;
      server = null;
      if (!open) return;
      open.closeAllConnections();
      await new Promise<void>((resolve) => open.close(() => resolve()));
    },
  };
}
