import { itemText, type ThreadState } from "@codeforge/client-runtime";
import { type ItemView, keptImages } from "@codeforge/contracts";
import { type ComponentProps, lazy, memo, Suspense, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/shallow";
import type { StoreApi } from "zustand/vanilla";
import { Alert, alertVariant } from "~/components/ui/alert.tsx";
import { Badge } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { CodeFrame, CodeLine } from "~/components/ui/code.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { cn } from "~/lib/utils.ts";
import { useClient } from "../client.tsx";
import { en, type MessageKey } from "../i18n/en.ts";
import { t } from "../i18n/t.ts";
import { BUILTIN_THEMES, useThemeState } from "../theme/apply.ts";
import { AgentImages } from "./AgentImages.tsx";
import { ArtifactCard } from "./ArtifactCard.tsx";
import { diffLineKinds } from "./diffLine.ts";
import { Markdown } from "./Markdown.tsx";
import { type RowIconSlot, rowIcon, toolSlot } from "./rowIcons.ts";
import { Step, StepRail } from "./Steps.tsx";
import { groupOpen } from "./toolCalls.ts";
import { useDisplayPrefs } from "./useDisplayPrefs.ts";
import { useRevealedText } from "./useRevealedText.ts";
import {
  currentCall,
  foldWork,
  groupStep,
  itemStep,
  todoStep,
  toolCalls,
  type Step as WorkStep,
} from "./workSteps.ts";
import { useWorkspaceUi } from "./workspace/context.tsx";

type Store = StoreApi<ThreadState>;

/** A quiet line in the timeline: a command, a group of them, the reasoning, a tool. */
const WORK_LINE =
  "-ml-1.5 flex w-full max-w-full items-center gap-[7px] rounded-[6px] border-0 bg-transparent px-1.5 py-[3px] text-left text-[13px] text-muted-foreground";
/** A line that opens: it lights up under the pointer, and its chevron turns as it opens. */
const WORK_HEAD = `group/work ${WORK_LINE} cursor-pointer hover:bg-accent hover:text-foreground`;
/** How one line of a diff is coloured, by its kind. */
const DIFF_LINE = {
  add: "text-success",
  del: "text-destructive",
  meta: "text-muted-foreground",
  same: "",
} as const;

/** The chevron at the end of a line that opens. */
function Chevron() {
  return (
    <span
      className="size-1.5 flex-none border-r-[1.5px] border-b-[1.5px] border-current [transform:rotate(-45deg)] [transition:transform_0.12s] group-open/work:[transform:rotate(45deg)] group-aria-expanded/work:[transform:rotate(45deg)]"
      aria-hidden="true"
    />
  );
}

/** A card in the timeline: a plan, a to-do list, a subagent. */
function ToolCard({ failed, className, ...props }: ComponentProps<"div"> & { failed?: boolean }) {
  return (
    <div
      data-slot="tool-card"
      className={cn(
        "mb-2 rounded-[10px] border border-border px-2.5 py-[7px]",
        failed && "border-[color-mix(in_srgb,var(--danger)_50%,var(--card-border))]",
        className,
      )}
      {...props}
    />
  );
}

const usd = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 3,
});
type Payload = Record<string, unknown>;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" ? v : null);

function StatusBadge(props: { item: ItemView }) {
  if (props.item.status === "running") return <Badge>{t("item.commandRunning")}</Badge>;
  if (props.item.status === "failed")
    return <Badge variant="destructive">{t("item.failed")}</Badge>;
  if (props.item.status === "stopped") return <Badge>{t("run.interrupted")}</Badge>;
  return null;
}

const AssistantText = memo(function AssistantText(props: { store: Store; item: ItemView }) {
  const text = useStore(props.store, (s) => itemText(s, props.item.id));
  const streaming = props.item.status === "running";
  const shown = useRevealedText(text, streaming);
  return (
    <div className="assistant-text" data-streaming={streaming ? "" : undefined}>
      <Markdown text={shown} streaming={streaming} />
      {props.item.status === "stopped" && (
        <p className="text-muted-foreground text-[12px]">{t("item.stopped")}</p>
      )}
    </div>
  );
});

/** Fetched the first time an agent shows a page: few threads have one (decision 347). */
const PageFrame = lazy(() => import("./PageFrame.tsx").then((m) => ({ default: m.PageFrame })));
const RowGlyph = lazy(() => import("./iconSets.tsx").then((m) => ({ default: m.RowGlyph })));
/** Holds the icon's place while the icons load, so the row does not shift. */
const GLYPH_ROOM = { flex: "none", width: 14, height: 14 } as const;

/**
 * The icon at the start of a timeline row, so a command, a group of them, the reasoning, a
 * subagent and each sort of tool tell apart (decision 257). Settings may change or drop it.
 */
function RowIcon(props: { slot: RowIconSlot; className?: string }) {
  const name = useDisplayPrefs((s) => rowIcon(props.slot, s.rowIcons));
  if (!name) return null;
  return (
    <Suspense fallback={<span style={GLYPH_ROOM} />}>
      <RowGlyph name={name} size={14} className={cn("flex-none", props.className)} />
    </Suspense>
  );
}

function Reasoning(props: { store: Store; item: ItemView }) {
  const text = useStore(props.store, (s) => itemText(s, props.item.id));
  const streaming = props.item.status === "running";
  const shown = useRevealedText(text, streaming);
  if (!text.trim()) return null;
  return (
    <details className="group/work my-0.5">
      <summary
        className={`${WORK_LINE} cursor-pointer list-none hover:bg-accent hover:text-foreground [&::-webkit-details-marker]:hidden`}
      >
        <RowIcon slot="reasoning" />
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
          {t("item.reasoning")}
        </span>
        <Chevron />
      </summary>
      <div
        className="assistant-text mx-0 mt-0.5 mb-2 ml-[13px] text-[13px] text-muted-foreground"
        data-streaming={streaming ? "" : undefined}
      >
        <Markdown text={shown} streaming={streaming} />
      </div>
    </details>
  );
}

/**
 * A command the agent ran, as one quiet line: what it was for (or the command itself), opening on
 * click to the full command and its output. It starts closed, running or not, so nothing opens
 * and shuts by itself (decision 247).
 */
function CommandItem(props: { item: ItemView }) {
  const { item } = props;
  const p = item.payload as Payload;
  const output = str(p.output);
  const command = str(p.command);
  const description = str(p.description);
  const exitCode = num(p.exitCode);
  const running = item.status === "running";
  const [open, setOpen] = useState(false);
  return (
    <div className="my-0.5">
      <button
        type="button"
        className={WORK_HEAD}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <RowIcon slot="command" />
        {description ? (
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
            {description}
          </span>
        ) : (
          <code className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap [font:12.5px_var(--font-code)]">
            {command}
          </code>
        )}
        <Chevron />
      </button>
      {open && (
        <div className="mx-0 mt-0.5 mb-2 ml-[13px]">
          <CodeLine>$ {command}</CodeLine>
          {output ? (
            <CodeFrame>{output}</CodeFrame>
          ) : (
            !running && (
              <p className="text-muted-foreground text-[12px] mt-1 mr-0 mb-0 ml-0">
                {t("item.noOutput")}
              </p>
            )
          )}
          {exitCode !== null && exitCode !== 0 && (
            <Badge variant="destructive" className="mt-1.5">
              exit {exitCode}
            </Badge>
          )}
        </div>
      )}
    </div>
  );
}

/** What names a tool call: its icon, its label, and in code what it was used on. */
function callName(item: ItemView): [slot: RowIconSlot, label: string, detail: string] {
  const p = item.payload as Payload;
  switch (item.kind) {
    case "command": {
      const description = str(p.description);
      return ["command", description, description ? "" : str(p.command)];
    }
    case "file-change": {
      const change = (Array.isArray(p.changes) ? (p.changes as Change[]) : []).at(-1);
      if (!change?.path) return ["file", t("item.fileChange"), ""];
      const label = t(change.kind === "written" ? "item.fileWritten" : "item.fileModified");
      return ["file", label, change.path.replace(/^.*[\\/]/, "")];
    }
    case "web-search":
      return ["webSearch", t("item.webSearch"), str(p.query)];
    case "web-fetch":
      return ["webFetch", t("item.webFetch"), str(p.url)];
    default:
      return [toolSlot(str(p.name)), str(p.name) || t("item.tool"), str(p.summary)];
  }
}

/**
 * Tool calls made back to back share one line over their rows (and the reasoning between them).
 * While the agent works (`live`) the line names the call it is on; afterwards it counts them
 * (decision 347). The group is folded or open as this device chose, the same while it runs as
 * afterwards (decisions 223 and 247). Open, its rows are a rail of their own (decision 326).
 */
function ToolGroup(props: { store: Store; items: ItemView[]; live: boolean }) {
  const calls = toolCalls(props.items);
  const current = props.live ? currentCall(props.items) : undefined;
  const [slot, label, detail] = current ? callName(current) : [];
  const failed = calls.filter((item) => itemStep(item) === "failed").length;
  const onlyCommands = calls.every((item) => item.kind === "command");
  const [choice, setChoice] = useState<boolean | null>(null);
  const keepOpen = useDisplayPrefs((s) => s.toolCallsOpen);
  const open = groupOpen(choice, keepOpen);
  return (
    <div className="my-0.5 mx-0">
      <button
        type="button"
        className={WORK_HEAD}
        aria-expanded={open}
        onClick={() => setChoice(!open)}
      >
        <RowIcon slot={slot ?? (onlyCommands ? "commands" : "tool")} />
        {current && (
          <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
            {label} <code className="[font:12.5px_var(--font-code)]">{detail}</code>
          </span>
        )}
        <span className={cn("flex-none whitespace-nowrap", current && "opacity-70")}>
          {onlyCommands && !current
            ? t("item.ranCommands", { count: calls.length })
            : t("item.toolCalls", { count: calls.length })}
          {failed > 0 && <> · {t("item.callsFailed", { count: failed })}</>}
        </span>
        <Chevron />
      </button>
      {open && (
        <StepRail className="mb-1">
          {props.items.map((item) => (
            <ItemStep key={item.id} store={props.store} item={item} />
          ))}
        </StepRail>
      )}
    </div>
  );
}

/**
 * One item as a step on the rail. Reasoning with no text yet shows nothing, not a lone mark.
 * Memoized like `ItemBlock`: a step that did not change is not drawn again (decision 234).
 */
const ItemStep = memo(function ItemStep(props: { store: Store; item: ItemView }) {
  const { item } = props;
  const blank = useStore(
    props.store,
    (s) => item.kind === "reasoning-summary" && !itemText(s, item.id).trim(),
  );
  if (blank) return null;
  return (
    <Step state={itemStep(item)}>
      <ItemBlock store={props.store} item={item} />
    </Step>
  );
});

/**
 * Images the agent looked at one after another, under one line ("Viewed 4 images") that folds
 * them away (decision 329). One the server could not keep is named by its path.
 */
function ImageViews(props: { items: ItemView[] }) {
  const [open, setOpen] = useState(true);
  const images = props.items.flatMap((item) => keptImages(item.payload));
  const unkept = props.items.filter((item) => keptImages(item.payload).length === 0);
  return (
    <div className="my-0.5">
      <button
        type="button"
        className={WORK_HEAD}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <RowIcon slot="image" />
        <span>{t("item.viewedImages", { count: props.items.length })}</span>
        <Chevron />
      </button>
      {open && (
        <>
          <AgentImages images={images} />
          {unkept.map((item) => (
            <div
              key={item.id}
              className="text-muted-foreground [font:12px_var(--font-code)] [overflow-wrap:anywhere]"
            >
              {str((item.payload as Payload).summary)}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

/**
 * The agent's work between its words: each command, tool, file change and thought a step with
 * its mark (a check once done), joined by a line, as other agent apps draw it (decision 326).
 * `live` says the agent is still at it: nothing has followed these steps and its turn goes on.
 */
export function WorkSteps(props: { store: Store; steps: WorkStep[]; live: boolean }) {
  return (
    <StepRail className="my-0.5">
      {props.steps.map((step, index) => {
        const live = props.live && index === props.steps.length - 1;
        return step.type === "tools" ? (
          <Step key={`group-${step.items[0]?.id}`} state={live ? "running" : groupStep(step.items)}>
            <ToolGroup store={props.store} items={step.items} live={live} />
          </Step>
        ) : step.type === "images" ? (
          <Step key={`images-${step.items[0]?.id}`} state={groupStep(step.items)}>
            <ImageViews items={step.items} />
          </Step>
        ) : (
          <ItemStep key={step.item.id} store={props.store} item={step.item} />
        );
      })}
    </StepRail>
  );
}

interface Change {
  path?: string;
  kind?: string;
  preview?: string;
}

export function DiffPreview(props: { text: string }) {
  const kinds = diffLineKinds(props.text);
  const lines = props.text.split("\n").map((text, n) => ({ n, text, kind: kinds[n] ?? "same" }));
  return (
    <CodeFrame>
      {lines.map((line) => (
        <span key={line.n} className={DIFF_LINE[line.kind]}>
          {line.text}
          {"\n"}
        </span>
      ))}
    </CodeFrame>
  );
}

/**
 * Files the agent wrote or edited, as one quiet line like a command's: it names the files and
 * opens to the change where the provider sent one (decision 211).
 */
function FileChange(props: { item: ItemView }) {
  const p = props.item.payload as Payload;
  const changes = (Array.isArray(p.changes) ? p.changes : []) as Change[];
  const [open, setOpen] = useState(false);
  const previews = changes.filter((c) => c.preview);
  const line = (
    <>
      {changes.length === 0 && (
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
          {t("item.fileChange")}
        </span>
      )}
      {changes.map((c) => (
        <span key={c.path} className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
          {c.kind === "written" ? t("item.fileWritten") : t("item.fileModified")}{" "}
          <code className="[font:12px_var(--font-code)]">{c.path}</code>
        </span>
      ))}
    </>
  );
  return (
    <div className="my-0.5">
      {previews.length > 0 ? (
        <button
          type="button"
          className={WORK_HEAD}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <RowIcon slot="file" />
          {line}
          <Chevron />
        </button>
      ) : (
        <div className={`${WORK_LINE} cursor-default`}>
          <RowIcon slot="file" />
          {line}
        </div>
      )}
      {str(p.error) && (
        <FieldError className="mt-0 mb-1 ml-[13px] mr-0 [overflow-wrap:anywhere]">
          {str(p.error)}
        </FieldError>
      )}
      {open && (
        <div className="mx-0 mt-0.5 mb-2 ml-[13px]">
          {previews.map((c) => (
            <DiffPreview key={c.path} text={c.preview ?? ""} />
          ))}
        </div>
      )}
    </div>
  );
}

function TodoList(props: { item: ItemView }) {
  const p = props.item.payload as Payload;
  const entries = (Array.isArray(p.entries) ? p.entries : []) as {
    text?: string;
    state?: string;
  }[];
  return (
    <ToolCard>
      <div className="flex items-center gap-2 flex-wrap text-[13px]">
        <span className="text-[12.5px] font-medium text-muted-foreground">{t("item.todo")}</span>
      </div>
      <StepRail className="mt-0.5">
        {entries.map((e) => (
          <Step key={e.text} state={todoStep(e.state)}>
            <div
              className={cn(
                "my-0.5 py-[3px] text-[13px] [overflow-wrap:anywhere]",
                e.state === "done" && "text-muted-foreground",
              )}
            >
              {e.text}
            </div>
          </Step>
        ))}
      </StepRail>
    </ToolCard>
  );
}

/**
 * A tool the agent used: its icon, its name and what it was used on. A long name, summary or
 * error wraps, breaking inside a word if it must, so the timeline never scrolls sideways. Images
 * it made or returned show under it (decision 329).
 */
function ToolCall(props: { item: ItemView }) {
  const [slot, label, summary] = callName(props.item);
  const p = props.item.payload as Payload;
  return (
    <div className="my-0.5">
      <div className={`${WORK_LINE} cursor-default items-start`}>
        <RowIcon slot={slot} className="mt-[3px]" />
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className="text-foreground">{label}</span>
          {summary && <span className="ml-[7px] [font:12px_var(--font-code)]">{summary}</span>}
        </span>
      </div>
      {str(p.error) && (
        <FieldError className="mt-0 mb-1 ml-[13px] mr-0 [overflow-wrap:anywhere]">
          {str(p.error)}
        </FieldError>
      )}
      <AgentImages images={keptImages(p)} large={str(p.name) === "Generate image"} />
    </div>
  );
}

/**
 * A subagent's call with its own work nested inside, collapsed until asked for (05 rule 14,
 * decision 247).
 */
function Subagent(props: { store: Store; item: ItemView }) {
  const { item } = props;
  const p = item.payload as Payload;
  const children = useStore(
    props.store,
    useShallow((s) =>
      Object.values(s.items)
        .filter((i) => i.parentItemId === item.id)
        .sort((a, b) => a.sequence - b.sequence),
    ),
  );
  const [open, setOpen] = useState(false);
  return (
    <ToolCard
      failed={item.status === "failed"}
      className={item.status === "running" ? "subagent-running" : undefined}
    >
      <div className="flex items-center gap-2 flex-wrap text-[13px]">
        <RowIcon slot="subagent" className="subagent-icon" />
        <span className="text-[12.5px] font-medium text-muted-foreground">
          {t("item.subagent")}
        </span>
        <span className="min-w-0 [font:12px_var(--font-code)] overflow-hidden text-ellipsis whitespace-nowrap">
          {str(p.label)}
        </span>
        {str(p.agentType) && <Badge>{str(p.agentType)}</Badge>}
        {item.status === "stopped" && p.leftRunning === true ? (
          <Badge>{t("subagents.left")}</Badge>
        ) : (
          <StatusBadge item={item} />
        )}
        {children.length > 0 && (
          <Button
            type="button"
            variant="link"
            size="sm"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? t("item.subagentHide") : t("item.subagentShow", { count: children.length })}
          </Button>
        )}
      </div>
      {str(p.error) && <FieldError className="[overflow-wrap:anywhere]">{str(p.error)}</FieldError>}
      {open && children.length > 0 && (
        <div className="mt-2 mr-0 mb-0 ml-1.5 pl-2.5 [border-left:2px_solid_var(--card-border)]">
          {foldWork(
            children.map((child) => ({ type: "item", at: child.sequence, item: child })),
          ).map((shown, index, all) =>
            shown.type === "work" ? (
              <WorkSteps
                key={`work-${shown.at}`}
                store={props.store}
                steps={shown.steps}
                live={item.status === "running" && index === all.length - 1}
              />
            ) : shown.type === "item" ? (
              <ItemBlock key={shown.item.id} store={props.store} item={shown.item} />
            ) : null,
          )}
        </div>
      )}
    </ToolCard>
  );
}

function Usage(props: { item: ItemView }) {
  const shown = useDisplayPrefs((s) => s.runUsage);
  const p = props.item.payload as Payload;
  const fmt = (n: number | null) =>
    n === null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
  const cost = num(p.costUsd);
  const ms = num(p.durationMs);
  if (!shown) return null;
  if (!num(p.inputTokens) && !num(p.outputTokens) && !cost) return null;
  return (
    <p className="mx-0 mt-0 mb-1 text-right text-[12px] text-muted-foreground">
      {t("usage.summary", { input: fmt(num(p.inputTokens)), output: fmt(num(p.outputTokens)) })}
      {cost !== null && cost > 0 && <> · {t("usage.cost", { cost: usd.format(cost) })}</>}
      {ms !== null && <> · {t("usage.duration", { seconds: (ms / 1000).toFixed(1) })}</>}
    </p>
  );
}

function Notice(props: { item: ItemView }) {
  const client = useClient();
  const ui = useWorkspaceUi();
  const p = props.item.payload as Payload;
  const params = (typeof p.params === "object" && p.params ? p.params : {}) as Record<
    string,
    string | number
  >;
  const key = str(p.textKey);
  // Built-in themes are named in the reader's language.
  const builtin = BUILTIN_THEMES.find((id) => id === params.themeId);
  const shown = builtin ? { ...params, theme: t(`theme.${builtin}`) } : params;
  const text = key in en ? t(key as MessageKey, shown) : str(p.code);
  const level = str(p.level) || "info";
  return (
    <Alert variant={alertVariant(level)} role={level === "error" ? "alert" : "status"}>
      <span className="[overflow-wrap:anywhere]">{text}</span>
      {p.action === "force-stop" && (
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() =>
            void client.command("run.interrupt", {
              threadId: props.item.threadId,
              runId: props.item.runId,
              force: true,
            })
          }
        >
          {t("notice.forceStop")}
        </Button>
      )}
      {p.action === "review-hooks" && ui && (
        <Button type="button" size="sm" onClick={ui.openHooks}>
          {t("notice.reviewHooks")}
        </Button>
      )}
      {p.action === "apply-theme" && <ApplyTheme themeId={str(params.themeId)} />}
    </Alert>
  );
}

/** An agent's theme suggestion (M8): this client's theme changes only when the user says so. */
function ApplyTheme(props: { themeId: string }) {
  const { selected, select } = useThemeState();
  if (!props.themeId) return null;
  const applied = selected === props.themeId;
  return (
    <Button type="button" size="sm" disabled={applied} onClick={() => select(props.themeId)}>
      {applied ? t("notice.themeApplied") : t("notice.applyTheme")}
    </Button>
  );
}

/** One renderer per item kind; every kind has a plain fallback so a newer server never breaks it. */
/** Memoized: an item that did not change is not drawn again when its run is (decision 234). */
export const ItemBlock = memo(function ItemBlock(props: { store: Store; item: ItemView }) {
  const { item } = props;
  const p = item.payload as Payload;
  switch (item.kind) {
    case "assistant-text":
      return <AssistantText store={props.store} item={item} />;
    case "reasoning-summary":
      return <Reasoning store={props.store} item={item} />;
    case "command":
      return <CommandItem item={item} />;
    case "file-change":
      return <FileChange item={item} />;
    case "plan":
      return (
        <ToolCard>
          <div className="flex items-center gap-2 flex-wrap text-[13px]">
            <span className="text-[12.5px] font-medium text-muted-foreground">
              {t("item.plan")}
            </span>
          </div>
          <div className="assistant-text">
            <Markdown text={str(p.text)} />
          </div>
        </ToolCard>
      );
    case "compaction":
      return <Alert>{t("item.compaction")}</Alert>;
    case "todo-list":
      return <TodoList item={item} />;
    case "tool-call":
    case "web-search":
    case "web-fetch":
      return <ToolCall item={item} />;
    case "subagent":
      return <Subagent store={props.store} item={item} />;
    case "usage":
      return <Usage item={item} />;
    case "notice":
      return <Notice item={item} />;
    case "page":
      return item.payload.artifact !== undefined ? (
        <ArtifactCard item={item} />
      ) : (
        <Suspense fallback={null}>
          <PageFrame item={item} />
        </Suspense>
      );
    default:
      return (
        <div className="text-muted-foreground text-[12px] [border:1px_dashed_var(--card-border)] rounded-sm py-1.5 px-2.5 mb-2">
          {t("item.unknown", { kind: item.kind })}
        </div>
      );
  }
});
