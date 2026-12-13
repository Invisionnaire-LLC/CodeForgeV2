import type {
  CustomModuleView,
  InstanceView,
  ModuleRead,
  ThreadId,
  ThreadView,
} from "@codeforge/contracts";

/**
 * The one door between a custom module's page and the app (decision 319). The page runs in the
 * same sandboxed frame as `show_page`, with no network; it asks through messages, and the app
 * answers with this device's own service calls, for the reads the module listed and no others.
 */
const MARK = "codeforgePage";
const OPS = ["read", "data.get", "data.set", "watch"] as const;
const PARAMS_LIMIT = 4 * 1024;
const VALUE_LIMIT = 64 * 1024;

export interface ModuleRequest {
  id: number;
  op: (typeof OPS)[number];
  name?: string;
  params?: Record<string, unknown>;
  key?: string;
  value?: string | null;
}

/** A page's request, or null for anything that is not one: those are ignored. */
export function moduleRequest(data: unknown): ModuleRequest | null {
  if (typeof data !== "object" || data === null) return null;
  const m = data as Record<string, unknown>;
  if (m[MARK] !== 1 || m.type !== "request") return null;
  const { id, op, name, params, key, value } = m;
  if (typeof id !== "number" || !Number.isInteger(id) || id < 0) return null;
  if (!OPS.includes(op as ModuleRequest["op"])) return null;
  const request: ModuleRequest = { id, op: op as ModuleRequest["op"] };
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
    if (value !== null && (typeof value !== "string" || value.length > VALUE_LIMIT)) return null;
    request.value = value;
  }
  if ((request.op === "read" || request.op === "watch") && request.name === undefined) return null;
  if (request.op === "data.set" && (request.key === undefined || request.value === undefined)) {
    return null;
  }
  return request;
}

export type ModuleAnswer =
  | { method: string; params: Record<string, unknown> }
  | { refuse: string }
  /** The frame answers from what the page already shows. */
  | { local: "thread" };

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** What a request becomes: one of this device's service calls, an answer of the frame's, or no. */
export function serviceFor(
  request: ModuleRequest,
  module: CustomModuleView,
  threadId: ThreadId,
): ModuleAnswer {
  if (request.op === "data.get") {
    return { method: "module.data.get", params: { moduleId: module.id } };
  }
  if (request.op === "data.set") {
    return {
      method: "module.data.set",
      params: { moduleId: module.id, key: request.key, value: request.value ?? null },
    };
  }
  const name = request.name ?? "";
  if (!module.reads.includes(name as ModuleRead)) {
    return { refuse: `This module did not ask to read ${name}.` };
  }
  if (request.op === "watch") {
    return name === "thread" ? { local: "thread" } : { refuse: `${name} cannot be watched.` };
  }
  const params = request.params ?? {};
  switch (name as ModuleRead) {
    case "thread":
      return { local: "thread" };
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
