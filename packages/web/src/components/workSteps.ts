import { type AskView, type ItemView, keptImages, type MessageView } from "@codeforge/contracts";

/** What a run's timeline holds, in order: its items, the agent's asks and the user's steers. */
export type Entry =
  | { type: "item"; at: number; item: ItemView }
  | { type: "ask"; at: number; ask: AskView }
  | { type: "steer"; at: number; message: MessageView };

/**
 * One step on the rail: an item, tool calls made back to back folded into one line, or images
 * the agent looked at one after another, in one strip.
 */
export type Step =
  | { type: "item"; item: ItemView }
  | { type: "tools"; items: ItemView[] }
  | { type: "images"; items: ItemView[] };

/** What a run shows: its entries, with the agent's work between them as rails of steps. */
export type Shown = Entry | { type: "work"; at: number; steps: Step[] };

/** How a step's mark on the rail looks (decision 326). */
export type StepState = "done" | "running" | "failed" | "stopped" | "pending" | "thought";

/** The item kinds that are the agent's work: each is a step on the rail. */
const WORK_KINDS: ReadonlySet<string> = new Set([
  "command",
  "reasoning-summary",
  "file-change",
  "tool-call",
  "web-search",
  "web-fetch",
]);

/** A look at an image (Codex's `imageView`), by the name its adapter gives the call. */
const isImageView = (item: ItemView) =>
  item.kind === "tool-call" && (item.payload as { name?: unknown }).name === "View image";

/** Reasoning that ended without a word: it draws nothing, so it parts nothing either. */
const isBlankThought = (item: ItemView) => {
  const { text } = item.payload as { text?: unknown };
  return (
    item.kind === "reasoning-summary" &&
    item.status !== "running" &&
    !(typeof text === "string" && text.trim())
  );
};

/** The tool calls in a stretch of work: all of it but the reasoning. */
export const toolCalls = (items: readonly ItemView[]) =>
  items.filter((item) => item.kind !== "reasoning-summary");

/**
 * The call a folded group names while the agent works: the newest one running, or between two
 * calls the last one made (decision 347).
 */
export function currentCall(items: readonly ItemView[]): ItemView | undefined {
  const calls = toolCalls(items);
  return calls.findLast((item) => item.status === "running") ?? calls.at(-1);
}

/**
 * The steps of one stretch of work. Tool calls of any sort that follow each other fold into one
 * step, with the reasoning between them (decision 347); a lone one stays a step of its own.
 * Images looked at in a row share a step too, even a lone one (decision 329), and a tool that
 * made or returned images stands alone, so folding never hides them.
 */
function stepsOf(work: ItemView[]): Step[] {
  const steps: Step[] = [];
  let run: ItemView[] = [];
  const flush = () => {
    if (toolCalls(run).length > 1) {
      steps.push({ type: "tools", items: run });
    } else {
      for (const item of run) steps.push({ type: "item", item });
    }
    run = [];
  };
  for (const item of work) {
    const last = steps.at(-1);
    if (isImageView(item)) {
      if (last?.type === "images" && run.every(isBlankThought)) {
        run = [];
        last.items.push(item);
      } else {
        flush();
        steps.push({ type: "images", items: [item] });
      }
    } else if (keptImages(item.payload).length > 0) {
      flush();
      steps.push({ type: "item", item });
    } else {
      run.push(item);
    }
  }
  flush();
  return steps;
}

/** A no-response notice taken back because the agent went on (decision 362). */
const isCleared = (item: ItemView) => item.kind === "notice" && item.payload.cleared === true;

/**
 * The agent's work between its text, asks and steers becomes one rail of steps; everything
 * else stays as it was.
 */
export function foldWork(entries: readonly Entry[]): Shown[] {
  const shown: Shown[] = [];
  let work: ItemView[] = [];
  const flush = () => {
    const first = work[0];
    if (first) shown.push({ type: "work", at: first.sequence, steps: stepsOf(work) });
    work = [];
  };
  for (const entry of entries) {
    if (entry.type === "item" && isCleared(entry.item)) continue;
    if (entry.type === "item" && WORK_KINDS.has(entry.item.kind)) {
      work.push(entry.item);
    } else {
      flush();
      shown.push(entry);
    }
  }
  flush();
  return shown;
}

/** Whether an item went wrong: it failed, a command exited non-zero, or a tool reported an error. */
function wentWrong(item: ItemView): boolean {
  if (item.status === "failed") return true;
  const p = item.payload as Record<string, unknown>;
  if (item.kind === "command") return typeof p.exitCode === "number" && p.exitCode !== 0;
  return typeof p.error === "string" && p.error !== "";
}

/** The mark of one item's step: reasoning that has finished is a quiet dot, not a check. */
export function itemStep(item: ItemView): StepState {
  if (item.status === "running") return "running";
  if (wentWrong(item)) return "failed";
  if (item.status === "stopped") return "stopped";
  return item.kind === "reasoning-summary" ? "thought" : "done";
}

/** The mark of a step that holds several items: the liveliest or worst of them. */
export function groupStep(items: readonly ItemView[]): StepState {
  const states = items.map(itemStep);
  for (const state of ["running", "failed", "stopped"] as const) {
    if (states.includes(state)) return state;
  }
  return "done";
}

/** The mark of a plan entry: done, being worked on, or still to come. */
export function todoStep(state: string | undefined): StepState {
  if (state === "done") return "done";
  return state === "in-progress" ? "running" : "pending";
}
