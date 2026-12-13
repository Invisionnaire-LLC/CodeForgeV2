import {
  type AskView,
  type CustomModuleView,
  hasPower,
  type InstanceView,
  type ItemView,
  type ModulePower,
  type ModuleRead,
  type RunView,
  type ThreadId,
  type ThreadView,
} from "@codeforge/contracts";

/**
 * The one door between a custom module's page and the app (decisions 319, 323). The page runs in
 * the same sandboxed frame as `show_page`; it asks through messages, and the app answers with this
 * device's own service calls and commands, for the reads and powers the module has and no others.
 */
const MARK = "codeforgePage";
const OPS = [
  "read",
  "data.get",
  "data.set",
  "watch",
  "send",
  "compose",
  "answer",
  "stop",
  "preview",
  "write",
  "run",
] as const;
type Op = (typeof OPS)[number];
const PARAMS_LIMIT = 20 * 1024;
const DATA_VALUE_LIMIT = 64 * 1024;
/** A message to the agent or the message box, as `run.send` takes it. */
const TEXT_LIMIT = 100_000;
/** A file to write: 8 MB, as base64. */
const WRITE_LIMIT = Math.ceil((8 * 1024 * 1024) / 3) * 4;
/** Strings in a feed item's payload are cut to this many characters. */
export const FEED_TEXT_LIMIT = 8 * 1024;

export interface ModuleRequest {
  id: number;
  op: Op;
  name?: string;
  params?: Record<string, unknown>;
  key?: string;
  value?: string | null;
}

const valueLimit = (op: Op) =>
  op === "write" ? WRITE_LIMIT : op === "send" || op === "compose" ? TEXT_LIMIT : DATA_VALUE_LIMIT;

/** A page's request, or null for anything that is not one: those are ignored. */
export function moduleRequest(data: unknown): ModuleRequest | null {
  if (typeof data !== "object" || data === null) return null;
  const m = data as Record<string, unknown>;
  if (m[MARK] !== 1 || m.type !== "request") return null;
  const { id, op, name, params, key, value } = m;
  if (typeof id !== "number" || !Number.isInteger(id) || id < 0) return null;
  if (!OPS.includes(op as Op)) return null;
  const request: ModuleRequest = { id, op: op as Op };
  if (name !== undefined) {
    if (typeof name !== "string" || name.length > 40) return null;
    request.name = name;
  }
  if (params !== undefined) {
    if (typeof params !== "object" || params === null || Array.isArray(params)) return null;
    const text = JSON.stringify(params);
    if (text === undefined || text.length > PARAMS_LIMIT) return null;
    request.params = params as Record<string, unknown>;
  }
  if (key !== undefined) {
    if (typeof key !== "string" || key.length < 1 || key.length > 100) return null;
    request.key = key;
  }
  if (value !== undefined) {
    if (value !== null && (typeof value !== "string" || value.length > valueLimit(request.op))) {
      return null;
    }
    request.value = value;
  }
  if ((request.op === "read" || request.op === "watch") && request.name === undefined) return null;
  if (request.op === "data.set" && (request.key === undefined || request.value === undefined)) {
    return null;
  }
  if (
    (request.op === "send" || request.op === "compose" || request.op === "write") &&
    typeof request.value !== "string"
  ) {
    return null;
  }
  return request;
}

/** What the frame answers itself, from the thread page it is shown on. */
export type LocalAnswer =
  | { local: "thread" | "limits" | "items" | "runs" | "asks" | "stop" }
  | { local: "image"; path: string }
  | { local: "compose"; text: string }
  | { local: "preview"; url: string };

export type ModuleAnswer =
  | { method: string; params: Record<string, unknown> }
  | { command: "run.send"; payload: { threadId: ThreadId; text: string } }
  | {
      command: "ask.respond";
      payload: { askId: string; answer: { optionId: string } };
    }
  | { refuse: string }
  | LocalAnswer;

const text = (value: unknown) => (typeof value === "string" ? value : "");
const FEEDS = ["items", "runs", "asks"] as const;
const WATCHABLE = ["thread", "limits", ...FEEDS] as const;

/** Why the module may not do what it asked, or null when it may. */
function refusal(module: CustomModuleView, need: ModuleRead | ModulePower): string | null {
  if ((FEEDS as readonly string[]).includes(need)) need = "feed";
  if (["feed", "act", "write", "run", "network"].includes(need)) {
    const power = need as ModulePower;
    if (hasPower(module, power)) return null;
    return module.powers.includes(power)
      ? `This module's ${power} power is off; the user can switch it on in Arrange → Your modules.`
      : `This module did not ask for the ${power} power.`;
  }
  return module.reads.includes(need as ModuleRead)
    ? null
    : `This module did not ask to read ${need}.`;
}

/** What a request becomes: a service call, a command, an answer of the frame's, or no. */
export function serviceFor(
  request: ModuleRequest,
  module: CustomModuleView,
  threadId: ThreadId,
): ModuleAnswer {
  const params = request.params ?? {};
  const deny = (need: ModuleRead | ModulePower) => {
    const why = refusal(module, need);
    return why === null ? null : { refuse: why };
  };
  switch (request.op) {
    case "data.get":
      return { method: "module.data.get", params: { moduleId: module.id } };
    case "data.set":
      return {
        method: "module.data.set",
        params: { moduleId: module.id, key: request.key, value: request.value ?? null },
      };
    case "send":
      return (
        deny("act") ?? {
          command: "run.send",
          payload: { threadId, text: request.value ?? "" },
        }
      );
    case "compose":
      return deny("act") ?? { local: "compose", text: request.value ?? "" };
    case "answer":
      return (
        deny("act") ?? {
          command: "ask.respond",
          payload: { askId: text(params.askId), answer: { optionId: text(params.optionId) } },
        }
      );
    case "stop":
      return deny("act") ?? { local: "stop" };
    case "preview": {
      const url = text(params.url);
      if (!/^https?:\/\//i.test(url)) return { refuse: "The preview shows http and https pages." };
      return deny("act") ?? { local: "preview", url };
    }
    case "write": {
      const base64 = params.base64 === true;
      return (
        deny("write") ?? {
          method: "files.write",
          params: {
            threadId,
            path: text(params.path),
            ...(base64 ? { base64: request.value ?? "" } : { text: request.value ?? "" }),
          },
        }
      );
    }
    case "run": {
      const timeoutMs = typeof params.timeoutMs === "number" ? params.timeoutMs : 30_000;
      return (
        deny("run") ?? {
          method: "terminal.exec",
          params: { threadId, command: text(params.command), timeoutMs },
        }
      );
    }
    case "watch": {
      const name = request.name ?? "";
      if (!(WATCHABLE as readonly string[]).includes(name)) {
        return { refuse: `${name} cannot be watched.` };
      }
      return deny(name as ModuleRead) ?? { local: name as (typeof WATCHABLE)[number] };
    }
    case "read":
      break;
  }
  const name = request.name ?? "";
  if ((FEEDS as readonly string[]).includes(name)) {
    return deny("feed") ?? { local: name as (typeof FEEDS)[number] };
  }
  const refused = deny(name as ModuleRead);
  if (refused) return refused;
  switch (name as ModuleRead) {
    case "thread":
      return { local: "thread" };
    case "limits":
      return { local: "limits" };
    case "image":
      return { local: "image", path: text(params.path) };
    case "changes":
      return { method: "git.status", params: { threadId } };
    case "files":
      return { method: "files.list", params: { threadId, dir: text(params.dir) } };
    case "file":
      return { method: "files.read", params: { threadId, path: text(params.path) } };
    case "pullRequest":
      return { method: "git.pullRequestStatus", params: { threadId } };
    case "usage":
      return {
        method: "usage.summary",
        params: { days: 1, tzOffsetMinutes: new Date().getTimezoneOffset() },
      };
  }
  return { refuse: `There is nothing called ${name} to read.` };
}

/** What a page may know of its thread: never the folder's path. */
export function threadSnapshot(
  thread: ThreadView,
  instance: Pick<InstanceView, "label"> | undefined,
) {
  return {
    title: thread.title,
    status: thread.status,
    model: thread.modelSelection.model,
    account: instance?.label ?? null,
    branch: thread.worktree?.branch || null,
    context: thread.context,
    lastActivityAt: thread.lastActivityAt,
  };
}

/** A payload with every string cut to `FEED_TEXT_LIMIT`, and nesting kept shallow. */
function bounded(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return value.length > FEED_TEXT_LIMIT ? value.slice(0, FEED_TEXT_LIMIT) : value;
  }
  if (typeof value !== "object" || value === null) return value;
  if (depth >= 6) return null;
  if (Array.isArray(value)) return value.slice(0, 500).map((v) => bounded(v, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, bounded(v, depth + 1)]));
}

/** A step of the agent's work, as a module with the feed power sees it. */
export function feedItem(item: ItemView) {
  return {
    id: item.id,
    runId: item.runId,
    kind: item.kind,
    status: item.status,
    startedAt: item.startedAt,
    endedAt: item.endedAt,
    parentItemId: item.parentItemId,
    payload: bounded(item.payload),
  };
}

export function feedRun(run: RunView) {
  return {
    id: run.id,
    status: run.status,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    failure: run.failure,
  };
}

export function feedAsk(ask: AskView) {
  return {
    id: ask.id,
    runId: ask.runId,
    kind: ask.kind,
    prompt: ask.prompt,
    detail: bounded(ask.detail),
    options: ask.options.map((o) => ({ id: o.id, label: o.label, tone: o.tone })),
    status: ask.status,
  };
}

/** The items that are new or changed since `before`, in order. */
export function changedItems(
  now: Readonly<Record<string, ItemView>>,
  before: Readonly<Record<string, ItemView>>,
): ItemView[] {
  return Object.values(now)
    .filter((item) => before[item.id] !== item)
    .sort((a, b) => a.sequence - b.sequence);
}

/** A run of the thread the Stop of a module would end, if one is going. */
export function runningRun(runs: Readonly<Record<string, RunView>>): RunView | null {
  return (
    Object.values(runs).find((r) => ["starting", "running", "waiting"].includes(r.status)) ?? null
  );
}
