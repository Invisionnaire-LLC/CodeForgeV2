import type { InstanceId } from "@codeforge/contracts";
import type { IdGenerator, Logger } from "@codeforge/shared";
import type { ProviderAdapter } from "./adapter.ts";
import { threadDirectory } from "./decide/checkpoint.ts";
import type { Engine } from "./engine.ts";
import type { JobHandler } from "./jobs.ts";

/** The prompt for a thread title (05 rule 20): the user's first message, quoted. */
export function titlePrompt(message: string): string {
  return [
    "Write a short title (3 to 7 words) for a coding conversation that starts with the message below.",
    "Reply with the title only: no quotes, no trailing period, no preamble.",
    "",
    "<message>",
    message.slice(0, 4000),
    "</message>",
  ].join("\n");
}

/** The prompt for a commit message, from the change's file list and a bounded diff. */
export function commitPrompt(files: readonly string[], diff: string): string {
  return [
    "Write a git commit message for the change below.",
    "Use a short imperative subject line (at most 72 characters), then a blank line, then a brief body only if it helps.",
    "Reply with the message only: no code fences, no preamble.",
    "",
    "<files>",
    ...files.slice(0, 200),
    "</files>",
    "<diff>",
    diff,
    "</diff>",
  ].join("\n");
}

/** A model's reply as a title: its first line, without quotes, markdown or a closing period. */
export function cleanTitle(reply: string): string | null {
  const line = reply
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return null;
  const title = line
    .replace(/^(?:title:\s*)/i, "")
    .replace(/^["'`*#\s]+|["'`*\s]+$/g, "")
    .replace(/\.$/, "")
    .trim();
  if (!title) return null;
  return title.length > 80 ? `${title.slice(0, 79).trimEnd()}…` : title;
}

/** A model's reply as a commit message: code fences and surrounding blank lines removed. */
export function cleanCommitMessage(reply: string): string | null {
  const text = reply
    .replace(/^```[\w-]*\n?/, "")
    .replace(/\n?```\s*$/, "")
    .trim();
  return text.length > 0 ? text : null;
}

export interface TitleJobDeps {
  engine: Engine;
  ids: IdGenerator;
  logger: Logger;
  adapterFor(instanceId: InstanceId): ProviderAdapter | null;
  /** The "title generation" setting (14). */
  enabled(): boolean;
}

/**
 * thread-title: asks the thread's provider for a title, off the thread's lane, and applies it only
 * while the title is still the automatic one. A failure keeps the title taken from the message;
 * it is never retried (05 rule 20).
 */
export function createThreadTitleHandler(deps: TitleJobDeps): JobHandler<"thread-title"> {
  return async ({ threadId, text }) => {
    if (!deps.enabled()) return;
    const thread = deps.engine.read.thread(threadId);
    const project = thread ? deps.engine.read.project(thread.projectId) : null;
    if (!thread || !project || thread.titleSource !== "auto") return;
    const adapter = deps.adapterFor(thread.instanceId);
    if (!adapter?.sideCall) return;
    try {
      const reply = await adapter.sideCall({
        cwd: threadDirectory(thread, project.rootPath),
        prompt: titlePrompt(text),
        timeoutMs: 60_000,
      });
      const title = cleanTitle(reply);
      if (!title) return;
      deps.engine.submit(deps.ids.next("command"), {
        type: "thread.autoTitle",
        payload: { threadId, title },
      });
    } catch (error) {
      deps.logger.warn("title generation failed", { threadId, error });
    }
  };
}
