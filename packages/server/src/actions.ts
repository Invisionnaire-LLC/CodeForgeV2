import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
  FileCommand,
  FileCommands,
  ProjectActionId,
  ProjectActionStatus,
  ProjectActionView,
  ProjectId,
  TerminalId,
  ThreadId,
} from "@codeforge/contracts";
import type { Logger } from "@codeforge/shared";
import type { Store } from "./db/store.ts";
import { threadShellEnvironment } from "./providers.ts";
import { ServiceError } from "./services/errors.ts";
import { placeOf } from "./services/gitService.ts";
import type { TerminalManager } from "./services/terminals.ts";

const ICONS = new Set(["play", "test", "lint", "configure", "build", "debug"]);

/** A project's actions as its list shows them: global ones first, then its own (03). */
export function actionsFor(store: Store, projectId: ProjectId): ProjectActionView[] {
  return [...store.read.projectActions(null), ...store.read.projectActions(projectId)];
}

/**
 * Commands from `codeforge.json` at the repository root: `{ "commands": [{ name, command,
 * icon? }] }` or `{ "commands": { "<name>": "<command>" } }`. Read-only rows until imported.
 */
export async function readFileCommands(root: string): Promise<FileCommands> {
  let text: string;
  try {
    text = await readFile(path.join(root, "codeforge.json"), "utf8");
  } catch {
    return { commands: [], problem: null };
  }
  try {
    const parsed = JSON.parse(text) as { commands?: unknown };
    const raw = parsed.commands;
    const commands: FileCommand[] = [];
    if (Array.isArray(raw)) {
      for (const entry of raw) {
        const e = entry as { name?: unknown; command?: unknown; icon?: unknown };
        if (typeof e.name === "string" && typeof e.command === "string") {
          commands.push({
            name: e.name.slice(0, 80),
            command: e.command.slice(0, 4000),
            icon: typeof e.icon === "string" && ICONS.has(e.icon) ? e.icon : null,
          });
        }
      }
    } else if (raw && typeof raw === "object") {
      for (const [name, command] of Object.entries(raw)) {
        if (typeof command === "string") {
          commands.push({ name: name.slice(0, 80), command: command.slice(0, 4000), icon: null });
        }
      }
    }
    return { commands: commands.slice(0, 100), problem: null };
  } catch {
    return { commands: [], problem: "codeforge.json is not valid JSON." };
  }
}

export interface ActionRunner {
  run(threadId: ThreadId, actionId: ProjectActionId): { terminalId: TerminalId };
  stop(threadId: ThreadId, actionId: ProjectActionId): void;
  status(threadId: ThreadId): ProjectActionStatus;
  /** A thread's worktree is ready: run its setup action (07, automatic runs). */
  worktreeReady(threadId: ThreadId): void;
  /** A thread's run settled: stop what stops on settle, then run what runs on settle. */
  runSettled(threadId: ThreadId): void;
}

/**
 * Runs project actions in the thread's terminals (07): typed into a shell in the thread's
 * worktree or project root, so the user sees and can interrupt them. The server remembers the
 * terminal each action last ran in, so any client can stop it.
 */
export function createActionRunner(deps: {
  store: Store;
  terminals: TerminalManager;
  logger: Logger;
  env?: NodeJS.ProcessEnv;
}): ActionRunner {
  const last = new Map<string, TerminalId>();
  const keyOf = (threadId: ThreadId, actionId: ProjectActionId) => `${threadId}:${actionId}`;
  const alive = (threadId: ThreadId, id: TerminalId | undefined) =>
    id !== undefined && deps.terminals.list(threadId).some((t) => t.id === id && t.running);

  function actionOf(threadId: ThreadId, actionId: ProjectActionId) {
    const { thread } = placeOf(deps.store, threadId);
    const action = deps.store.read.projectAction(actionId);
    if (!action || (action.projectId !== null && action.projectId !== thread.projectId)) {
      throw new ServiceError("not_found", "No such action for this project.");
    }
    return action;
  }

  function run(threadId: ThreadId, actionId: ProjectActionId) {
    const action = actionOf(threadId, actionId);
    const { thread, cwd } = placeOf(deps.store, threadId);
    const project = deps.store.read.project(thread.projectId);
    const key = keyOf(threadId, actionId);
    const previous = last.get(key);
    let terminalId: TerminalId;
    if (previous && alive(threadId, previous)) {
      terminalId = previous;
    } else {
      // The project root always; the worktree too when the thread has one (07).
      const env = {
        ...threadShellEnvironment(
          deps.env ?? process.env,
          deps.store.read.instance(thread.instanceId),
        ),
        CODEFORGE_PROJECT_ROOT: project?.rootPath ?? cwd,
        ...(thread.worktree ? { CODEFORGE_WORKTREE_PATH: cwd } : {}),
      };
      terminalId = deps.terminals.open({
        threadId,
        cwd,
        cols: 120,
        rows: 30,
        title: action.label,
        env,
      }).id;
      last.set(key, terminalId);
    }
    deps.terminals.input(terminalId, `${action.command}\r`);
    deps.logger.info("project action run", { threadId, actionId, terminalId });
    return { terminalId };
  }

  function stop(threadId: ThreadId, actionId: ProjectActionId) {
    const id = last.get(keyOf(threadId, actionId));
    if (id && alive(threadId, id)) deps.terminals.input(id, "\x03");
  }

  function automatic(threadId: ThreadId, flag: "runOnWorktreeCreate" | "runOnSettle") {
    const thread = deps.store.read.thread(threadId);
    if (!thread) return [];
    // The most specific wins: the project's own over global ones (03).
    const own = deps.store.read.projectActions(thread.projectId).filter((a) => a[flag]);
    return own.length > 0 ? own : deps.store.read.projectActions(null).filter((a) => a[flag]);
  }

  const safely = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      deps.logger.warn("automatic project action failed", { error });
    }
  };

  return {
    run,
    stop,
    status(threadId) {
      const running: Record<string, TerminalId> = {};
      for (const [key, id] of last) {
        const [thread, action] = key.split(":");
        if (thread === threadId && action && alive(threadId, id)) running[action] = id;
      }
      return { running };
    },
    worktreeReady(threadId) {
      for (const action of automatic(threadId, "runOnWorktreeCreate")) {
        safely(() => run(threadId, action.id));
      }
    },
    runSettled(threadId) {
      const thread = deps.store.read.thread(threadId);
      if (!thread) return;
      for (const action of actionsFor(deps.store, thread.projectId)) {
        if (action.stopOnSettle) safely(() => stop(threadId, action.id));
      }
      for (const action of automatic(threadId, "runOnSettle")) {
        safely(() => run(threadId, action.id));
      }
    },
  };
}
