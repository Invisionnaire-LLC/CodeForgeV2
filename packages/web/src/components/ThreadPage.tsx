import { itemText, type ThreadState } from "@codeforge/client-runtime";
import {
  type AttachmentRef,
  continuesConversation,
  type DiffTarget,
  type FilesImageResult,
  type ItemView,
  isSlashCommand,
  type MessageView,
  parseCommandRun,
  type RunView,
  type TerminalView,
  type ThreadView as Thread,
  type ThreadId,
  type ThreadStatus,
} from "@codeforge/contracts";
import { useNavigate, useParams } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  CornerDownRight,
  FileDiff,
  Paperclip,
  Pencil,
  Square,
  Undo2,
  X,
} from "lucide-react";
import {
  createContext,
  type FormEvent,
  type KeyboardEvent,
  lazy,
  memo,
  type ReactNode,
  type RefObject,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { Badge } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { PageTitle } from "~/components/ui/page-header.tsx";
import { cn } from "~/lib/utils.ts";
import { applyLayout } from "../board/Arrange.tsx";
import { savedVersions, useArtifacts } from "../board/artifacts.ts";
import { Board } from "../board/Board.tsx";
import { useFolds } from "../board/folds.ts";
import { addModule, newId, setActive } from "../board/grid.ts";
import { ModuleBody, type ModuleContext, moduleTitle } from "../board/modules.tsx";
import type { StartAdding } from "../board/pointer.ts";
import { sideOf, sidesOf } from "../board/sides.ts";
import { TILE_TITLE } from "../board/tile.ts";
import { useArranging } from "../board/useArranging.ts";
import { useBoard } from "../board/useBoard.ts";
import { useSideActions } from "../board/useSideActions.ts";
import { useSides } from "../board/useSides.ts";
import { useYourModules } from "../board/useYourModules.ts";
import { useCan, useClient, useShell, useThreadStore } from "../client.tsx";
import { formatShortcut } from "../commands/keys.ts";
import { useAction } from "../commands/registry.ts";
import { errorText, failureText, t } from "../i18n/t.ts";
import { themeEvent, themeState } from "../theme/events.ts";
import { AskCard } from "./AskCard.tsx";
import { AttachmentChips, MessageAttachments, useAttachmentDraft } from "./Attachments.tsx";
import { askText } from "./askText.ts";
import { ShellRunner } from "./CodeBlock.tsx";
import { CommandRunCard } from "./CommandRunCard.tsx";
import { COMPLETION_MENU_ID, completionOptionId } from "./CompletionMenu.tsx";
import { ContextMenu } from "./ContextMenu.tsx";
import { copyText } from "./copyText.ts";
import { readDraft, writeDraft } from "./drafts.ts";
import { FileLinks } from "./FileChip.tsx";
import type { FileTarget } from "./fileLinks.ts";
import { followsBottom } from "./followBottom.ts";
import { ItemBlock, WorkSteps } from "./Items.tsx";
import { keepSame } from "./keepSame.ts";
import { MentionMenu, useMentionFiles } from "./MentionMenu.tsx";
import { insertMention, mentionAt } from "./mention.ts";
import { projectLabel } from "./projectLabel.ts";
import { ImageLinks } from "./ReplyImage.tsx";
import { RunDebug } from "./RunDebug.tsx";
import { replyText } from "./replyText.ts";
import { retryAccount } from "./retryAccount.ts";
import { runActivity, runBusy } from "./runActivity.ts";
import { SkillMenu, useSkills } from "./SkillMenu.tsx";
import { StatusDot } from "./StatusDot.tsx";
import { kindLabel } from "./settings/kinds.ts";
import { insertSkill, slashAt } from "./slash.ts";
import { useThreadSettings } from "./ThreadSettings.tsx";
import {
  deleteThread,
  moveThreadItems,
  promoteThread,
  regenerateTitle,
  renameThread,
  useSettleThread,
} from "./threadActions.ts";
import { formatReset, LimitMeters, usePassed } from "./UsageLimits.tsx";
import { useTopbarSlot } from "./useTopbarSlot.ts";
import { type Entry, foldWork } from "./workSteps.ts";
import {
  type RevealKind,
  useWorkspaceUi,
  WorkspaceContext,
  type WorkspaceUi,
} from "./workspace/context.tsx";
import { HooksDialog } from "./workspace/GitControls.tsx";
import { RollbackDialog } from "./workspace/RollbackDialog.tsx";

// Opened now and then, from the Usage chunk so they add no file (decision 354).
// Shares the Usage chunk, as the other late modules do (decision 262).
const ArtifactView = lazy(() =>
  import("./UsageDialog.tsx").then((m) => ({ default: m.ArtifactView })),
);
const ArrangeBar = lazy(() => import("./UsageDialog.tsx").then((m) => ({ default: m.ArrangeBar })));

const YourModules = lazy(() =>
  import("./UsageDialog.tsx").then((m) => ({ default: m.YourModules })),
);

type Store = StoreApi<ThreadState>;

/** Lets timeline controls put text back into the composer (cancelled or unstarted messages). */
const DraftContext = createContext<(text: string) => void>(() => {});

const ACTIVE = new Set(["starting", "running", "waiting"]);

/** Changes and rollback for a finished run, from its checkpoint (S30, S31). */
function RunWorkspace(props: { run: RunView }) {
  const ui = useWorkspaceUi();
  const canRestore = useCan("files-write");
  const { run } = props;
  if (!ui || run.rolledBackAt !== null) return null;
  if (run.checkpointState === "pending") {
    return <span className="text-muted-foreground text-[12px]">{t("run.checkpointPending")}</span>;
  }
  if (run.checkpointState === "failed") {
    return <Badge variant="warning">{t("run.checkpointFailed")}</Badge>;
  }
  if (run.checkpointState !== "captured") return null;
  return (
    <span className="inline-flex gap-0.5">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t("run.changes")}
        title={t("run.changes")}
        onClick={() => ui.showDiff({ kind: "run", runId: run.id })}
      >
        <FileDiff size={15} aria-hidden="true" />
      </Button>
      {canRestore && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("run.rollback")}
          title={t("run.rollback")}
          onClick={() => ui.openRollback(run)}
        >
          <Undo2 size={15} aria-hidden="true" />
        </Button>
      )}
    </span>
  );
}

/** Copies everything the agent wrote in a run (decision 212). */
function CopyReply(props: { store: Store; run: RunView; latest: boolean }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const copy = async () => {
    const s = props.store.getState();
    const items = Object.values(s.items).filter((item) => item.runId === props.run.id);
    const done = await copyText(replyText(items, (id) => itemText(s, id)));
    setState(done ? "copied" : "failed");
    window.setTimeout(() => setState("idle"), 2000);
  };
  useAction("run.copyReply", () => void copy(), { enabled: props.latest });
  const label =
    state === "copied" ? t("run.copied") : state === "failed" ? t("run.copyFailed") : t("run.copy");
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      onClick={() => void copy()}
    >
      {state === "copied" ? (
        <Check size={15} aria-hidden="true" />
      ) : (
        <Copy size={15} aria-hidden="true" />
      )}
    </Button>
  );
}

/** What the live run is doing, naming the thread's provider while it starts and connects. */
function RunActivity(props: { store: Store; run: RunView; working: boolean }) {
  const instanceId = useStore(props.store, (s) => s.thread?.instanceId);
  const kind = useShell((s) => s.instances.find((i) => i.id === instanceId)?.kind);
  const text = runActivity(props.run, {
    provider: kind ? kindLabel(kind) : null,
    working: props.working,
  });
  if (!runBusy(props.run)) return <Badge>{text}</Badge>;
  return (
    <Badge className="inline-flex items-baseline gap-[3px]">
      <span className="chip-shine">{text}</span>
      <span className="chip-dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
    </Badge>
  );
}

function RunFooter(props: {
  store: Store;
  run: RunView;
  latest: boolean;
  userText: string | null;
  hasReply: boolean;
  /** Something other than reasoning is in progress in this run. */
  working: boolean;
}) {
  const { run } = props;
  const copyReply = props.hasReply && (
    <CopyReply store={props.store} run={run} latest={props.latest} />
  );
  const client = useClient();
  const setDraft = useContext(DraftContext);
  const instanceId = useStore(props.store, (s) => s.thread?.instanceId ?? null);
  if (run.rolledBackAt !== null) {
    return (
      <div
        className="flex items-center justify-end gap-2 text-[12px] text-muted-foreground"
        role="status"
      >
        <Badge>{t("run.rolledBack")}</Badge>
      </div>
    );
  }
  if (run.status === "completed") {
    return run.checkpointState === "none" && !props.hasReply ? null : (
      <div className="-mr-1.5 flex items-center justify-end gap-0.5 text-[12px] text-muted-foreground min-h-0">
        {copyReply}
        <RunWorkspace run={run} />
      </div>
    );
  }
  if (run.status === "failed" || run.status === "interrupted") {
    const notStarted = run.status === "interrupted" && run.startedAt === null;
    const resetAt = run.failure?.code === "usage_limit" ? (run.failure.resetAt ?? null) : null;
    return (
      <div
        className="flex items-center justify-end gap-2 text-[12px] text-muted-foreground justify-start text-destructive"
        role="status"
      >
        <Badge variant="destructive">{t(`run.${run.status}`)}</Badge>
        {run.failure?.code === "workspace_missing" && <FixPathButton threadId={run.threadId} />}
        {notStarted ? (
          <span>{t("run.notStarted")}</span>
        ) : resetAt !== null ? (
          <span>{t("run.limitResets", { time: formatReset(resetAt) })}</span>
        ) : (
          run.failure && <span>{failureText(run.failure)}</span>
        )}
        {notStarted && props.userText !== null && (
          <Button type="button" variant="link" onClick={() => setDraft(props.userText ?? "")}>
            {t("run.editResend")}
          </Button>
        )}
        {props.latest && !notStarted && (
          <RetryControls run={run} resetAt={resetAt} instanceId={instanceId} />
        )}
        {copyReply}
        <RunWorkspace run={run} />
      </div>
    );
  }
  if (run.status === "queued") {
    return (
      <div
        className="flex items-center justify-end gap-2 text-[12px] text-muted-foreground"
        role="status"
      >
        <Badge>{run.recoveries > 0 ? t("run.recovering") : t("run.queued")}</Badge>
        {run.attempt === 0 && <SteerQueued store={props.store} run={run} text={props.userText} />}
        {run.attempt === 0 && (
          <Button
            type="button"
            variant="link"
            onClick={() => void client.command("run.cancelQueued", { runId: run.id })}
          >
            {t("run.cancel")}
          </Button>
        )}
      </div>
    );
  }
  return (
    <div
      className="flex items-center justify-end gap-2 text-[12px] text-muted-foreground"
      role="status"
      aria-live="polite"
    >
      <RunActivity store={props.store} run={run} working={props.working} />
    </div>
  );
}

/** Sends a queued message into the running turn, where the thread's agent can take it. */
function SteerQueued(props: { store: Store; run: RunView; text: string | null }) {
  const client = useClient();
  const { run } = props;
  const instanceId = useStore(props.store, (s) => s.thread?.instanceId);
  const canSteer = useShell(
    (s) => s.instances.find((i) => i.id === instanceId)?.capabilities.steer === true,
  );
  const running = useStore(props.store, (s) =>
    Object.values(s.runs).some((r) => ACTIVE.has(r.status) && r.stopRequestedAt === null),
  );
  const next = useStore(
    props.store,
    (s) => !Object.values(s.runs).some((r) => r.status === "queued" && r.createdAt < run.createdAt),
  );
  const offered = canSteer && running && props.text !== null && !isSlashCommand(props.text);
  const steer = () => void client.command("run.steerQueued", { runId: run.id });
  useAction("run.steerQueued", steer, { enabled: offered && next });
  if (!offered) return null;
  return (
    <Button type="button" variant="link" title={t("run.steerQueuedHint")} onClick={steer}>
      {t("run.steerQueued")}
    </Button>
  );
}

/** The project folder moved: point the project at its new place, then retry (S03). */
function FixPathButton(props: { threadId: Thread["id"] }) {
  const client = useClient();
  const admin = useCan("admin");
  const project = useShell((s) => {
    const thread = s.threads[props.threadId];
    return thread ? s.projects[thread.projectId] : undefined;
  });
  const [error, setError] = useState<string | null>(null);
  if (!admin || !project) return null;
  const fix = async () => {
    const next = await askText({
      title: t("project.fixPath"),
      label: t("project.fixPathPrompt", { path: project.rootPath }),
      value: project.rootPath,
    });
    if (!next) return;
    const result = await client.command("project.relocate", {
      projectId: project.id,
      rootPath: next,
    });
    setError(result.status === "rejected" ? errorText(result.error.code) : null);
  };
  return (
    <>
      <Button type="button" variant="link" onClick={() => void fix()}>
        {t("project.fixPath")}
      </Button>
      {error && <FieldError as="span">{error}</FieldError>}
    </>
  );
}

/**
 * Retry, held back until a usage limit resets (S17); or wait for the reset and retry by itself,
 * which the user can call off (05 rule 17).
 */
function RetryControls(props: { run: RunView; resetAt: number | null; instanceId: string | null }) {
  const client = useClient();
  const { run, resetAt } = props;
  const reset = usePassed(resetAt);
  const elsewhere = useRetryElsewhere(run, props.instanceId);
  // Another account that is not limited can go on now (decision 264).
  const goOn = !reset && elsewhere.target && (
    <Button type="button" variant="link" onClick={elsewhere.go}>
      {t("run.retryOn", { account: elsewhere.target.label })}
    </Button>
  );
  if (run.retryAt !== null && !reset) {
    return (
      <>
        {goOn}
        <Badge>{t("run.retryScheduled", { time: formatReset(run.retryAt) })}</Badge>
        <Button
          type="button"
          variant="link"
          onClick={() => void client.command("run.cancelRetryAtReset", { runId: run.id })}
        >
          {t("run.stopWaiting")}
        </Button>
      </>
    );
  }
  return (
    <>
      <Button
        type="button"
        variant="link"
        disabled={!reset}
        title={reset ? undefined : t("run.retryAfterReset")}
        onClick={() => void client.command("run.retry", { runId: run.id })}
      >
        {t("run.retry")}
      </Button>
      {!reset && (
        <Button
          type="button"
          variant="link"
          onClick={() => void client.command("run.retryAtReset", { runId: run.id })}
        >
          {t("run.retryAtReset")}
        </Button>
      )}
      {goOn}
    </>
  );
}

/**
 * Retrying a run stopped by a usage limit on another account (decision 264): the account
 * `retryAccount` picks, after the same warning as a switch when it is another provider's.
 */
function useRetryElsewhere(run: RunView | null, instanceId: string | null | undefined) {
  const client = useClient();
  const instances = useShell((s) => s.instances);
  const limited = run?.status === "failed" && run.failure?.code === "usage_limit";
  const current = instances.find((i) => i.id === instanceId);
  const target = limited && current ? retryAccount(current.id, instances, Date.now()) : null;
  const go = () => {
    if (!run || !current || !target) return;
    if (
      !continuesConversation(current, target) &&
      !window.confirm(t("account.switchHandoff", { account: target.label }))
    ) {
      return;
    }
    void client.command("run.retry", { runId: run.id, instanceId: target.id });
  };
  return { target, go };
}

function SteerBubble(props: { message: MessageView }) {
  const state = props.message.steer;
  return (
    <div className="mx-0 mt-1 mb-2.5">
      <div className="whitespace-pre-wrap [word-wrap:break-word] py-2 px-4 rounded-[16px] bg-transparent ml-auto max-w-[80%] w-[fit-content] mb-0.5 [border:1px_dashed_var(--accent)]">
        {props.message.text}
      </div>
      <MessageAttachments attachments={props.message.attachments} />
      {state && (
        <p className="m-0 text-right text-[12px] text-muted-foreground">{t(`steer.${state}`)}</p>
      )}
    </div>
  );
}

/** Whether two entries show the same thing: an item, ask or message is replaced when it changes. */
const sameEntry = (a: Entry, b: Entry) =>
  a.at === b.at &&
  (a.type === "item"
    ? b.type === "item" && a.item === b.item
    : a.type === "ask"
      ? b.type === "ask" && a.ask === b.ask
      : b.type === "steer" && a.message === b.message);

const NO_ATTACHMENTS: readonly AttachmentRef[] = [];

/**
 * Rewinds the conversation to before this message and puts it back in the message box, to
 * change and send again (decision 378). Offered while nothing runs or waits in the thread.
 */
function EditMessage(props: { store: Store; run: RunView; text: string; latest: boolean }) {
  const ui = useWorkspaceUi();
  const canWrite = useCan("files-write");
  const { run } = props;
  const instanceId = useStore(props.store, (s) => s.thread?.instanceId);
  const canRewind = useShell(
    (s) => s.instances.find((i) => i.id === instanceId)?.capabilities.rollback === "conversation",
  );
  const busy = useStore(props.store, (s) =>
    Object.values(s.runs).some((r) => ACTIVE.has(r.status) || r.status === "queued"),
  );
  const offered = ui !== null && canWrite && canRewind && !busy && run.rolledBackAt === null;
  const open = () => ui?.openRollback(run, props.text);
  useAction("run.editLastMessage", open, { enabled: offered && props.latest });
  if (!offered) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="shrink-0 text-muted-foreground opacity-0 group-hover/user:opacity-100 focus-visible:opacity-100"
      aria-label={t("edit.button")}
      title={t("edit.button")}
      onClick={open}
    >
      <Pencil size={14} aria-hidden="true" />
    </Button>
  );
}

/** The user's message: a bubble, or the card of a command a Run button ran (decision 308). */
function UserText(props: { text: string; edit?: ReactNode }) {
  const commandRun = useMemo(() => parseCommandRun(props.text), [props.text]);
  if (commandRun) return <CommandRunCard run={commandRun} />;
  return (
    <div className="group/user mb-3.5 flex items-center justify-end gap-1">
      {props.edit}
      <div
        data-cf="user-message"
        className="whitespace-pre-wrap [word-wrap:break-word] py-2 px-4 rounded-[16px] bg-message min-w-0 max-w-[80%] w-[fit-content]"
      >
        {props.text}
      </div>
    </div>
  );
}

const RunBlock = memo(function RunBlock(props: {
  store: Store;
  run: RunView;
  userText: string | null;
  userAttachments: readonly AttachmentRef[];
  entries: Entry[];
  latest: boolean;
}) {
  return (
    <article className={cn("mb-6.5", props.run.rolledBackAt !== null && "opacity-55")}>
      {props.userText !== null && props.run.author === "scheduled" && (
        <Badge className="table mt-0 mr-0 mb-1 ml-auto">{t("run.scheduled")}</Badge>
      )}
      {props.userText !== null && (
        <UserText
          text={props.userText}
          edit={
            <EditMessage
              store={props.store}
              run={props.run}
              text={props.userText}
              latest={props.latest}
            />
          }
        />
      )}
      <MessageAttachments attachments={props.userAttachments} />
      {foldWork(props.entries).map((entry, index, all) =>
        entry.type === "work" ? (
          <WorkSteps
            key={`work-${entry.at}`}
            store={props.store}
            steps={entry.steps}
            live={props.run.endedAt === null && index === all.length - 1}
          />
        ) : entry.type === "item" ? (
          <ItemBlock key={entry.item.id} store={props.store} item={entry.item} />
        ) : entry.type === "ask" ? (
          <AskCard key={entry.ask.id} ask={entry.ask} />
        ) : (
          <SteerBubble key={entry.message.id} message={entry.message} />
        ),
      )}
      <RunDebug
        run={props.run}
        usage={
          props.entries.findLast(
            (entry): entry is Extract<Entry, { type: "item" }> =>
              entry.type === "item" && entry.item.kind === "usage",
          )?.item ?? null
        }
      />
      <RunFooter
        store={props.store}
        run={props.run}
        latest={props.latest}
        userText={props.userText}
        hasReply={props.entries.some(
          (entry) => entry.type === "item" && entry.item.kind === "assistant-text",
        )}
        working={props.entries.some(
          (entry) =>
            entry.type === "item" &&
            entry.item.status === "running" &&
            entry.item.kind !== "reasoning-summary",
        )}
      />
    </article>
  );
});

/** Asks and steers sit after the last item that started before them. */
function placeAfter(items: ItemView[], at: number): number {
  const before = items.filter((i) => i.startedAt <= at);
  return before.reduce((max, i) => Math.max(max, i.sequence), 0) + 0.5;
}

function Timeline(props: { store: Store; threadId: ThreadId }) {
  const { store } = props;
  const client = useClient();
  const runs = useStore(store, (s) => s.runs);
  const messages = useStore(store, (s) => s.messages);
  const items = useStore(store, (s) => s.items);
  const asks = useStore(store, (s) => s.asks);
  const pendingSends = useStore(store, (s) => s.pendingSends);
  const hasOlder = useStore(store, (s) => s.hasOlder);
  const loadingOlder = useStore(store, (s) => s.loadingOlder);
  const [showRolledBack, setShowRolledBack] = useState(false);

  // Images a reply names are shown from this thread's folder (decision 237).
  const linkImage = useCallback(
    (path: string) =>
      client
        .call("files.image", { threadId: props.threadId, path })
        .then((r) => (r as FilesImageResult).url),
    [client, props.threadId],
  );
  // A file a reply points at opens on the server's computer, wherever it is (decision 359).
  const openFile = useCallback(
    (target: FileTarget) => client.call("files.openLink", { threadId: props.threadId, ...target }),
    [client, props.threadId],
  );
  // A one-line shell block runs in a new terminal of this thread, brought forward; the server
  // sends its output to the agent when it ends (decisions 305, 308).
  const ui = useWorkspaceUi();
  const canTerminal = useCan("terminal");
  const runShell = useCallback(
    async (command: string) => {
      const view = (await client.call("terminal.run", {
        threadId: props.threadId,
        command,
        cols: 100,
        rows: 20,
      })) as TerminalView;
      ui?.showTerminal(view.id);
    },
    [client, props.threadId, ui],
  );
  const shown = useRef(new Map<string, Entry[]>());
  const blocks = useMemo(() => {
    const itemsByRun = new Map<string, ItemView[]>();
    for (const item of Object.values(items)) {
      const list = itemsByRun.get(item.runId) ?? [];
      list.push(item);
      itemsByRun.set(item.runId, list);
    }
    const entriesFor = (run: RunView): Entry[] => {
      const runItems = itemsByRun.get(run.id) ?? [];
      // A subagent's own items show inside its card, not in the run's flow.
      const entries: Entry[] = runItems
        .filter((item) => item.parentItemId === null || item.parentItemId === undefined)
        .map((item) => ({ type: "item", at: item.sequence, item }));
      for (const ask of Object.values(asks)) {
        if (ask.runId === run.id) {
          entries.push({ type: "ask", at: placeAfter(runItems, ask.createdAt), ask });
        }
      }
      for (const message of Object.values(messages)) {
        if (message.runId === run.id && message.steer && message.steer !== "requeued") {
          entries.push({ type: "steer", at: placeAfter(runItems, message.createdAt), message });
        }
      }
      return entries.sort((a, b) => a.at - b.at);
    };
    const textByMessage = new Map(Object.values(messages).map((m) => [m.id, m.text]));
    const filesByMessage = new Map(Object.values(messages).map((m) => [m.id, m.attachments]));
    const ordered = Object.values(runs)
      .filter((r) => showRolledBack || r.rolledBackAt === null)
      .sort((a, b) => a.ordinal - b.ordinal);
    const latestDone = [...ordered]
      .reverse()
      .find((r) => r.status !== "queued" && r.rolledBackAt === null);
    // A streaming reply replaces one item ten times a second. Every other run keeps the list it
    // had, so its memoized block is not drawn again (decision 234).
    const entries = new Map(
      ordered.map((run) => [
        run.id,
        keepSame(shown.current.get(run.id), entriesFor(run), sameEntry),
      ]),
    );
    shown.current = entries;
    return ordered.map((run) => ({
      run,
      userText: run.userMessageId ? (textByMessage.get(run.userMessageId) ?? null) : null,
      userAttachments:
        (run.userMessageId ? filesByMessage.get(run.userMessageId) : undefined) ?? NO_ATTACHMENTS,
      entries: entries.get(run.id) ?? [],
      latest: run.id === latestDone?.id,
    }));
  }, [runs, messages, items, asks, showRolledBack]);
  const rolledBack = useMemo(
    () => Object.values(runs).filter((r) => r.rolledBackAt !== null).length,
    [runs],
  );

  // Keep the view pinned to the newest output while the user is at the bottom; scrolling up
  // releases it so streaming never yanks the view.
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const lastTop = useRef(0);
  const [showJump, setShowJump] = useState(false);
  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || !content) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) scroller.scrollTop = scroller.scrollHeight;
      else setShowJump(true);
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    pinned.current = followsBottom(pinned.current, lastTop.current, el);
    lastTop.current = el.scrollTop;
    if (pinned.current) setShowJump(false);
  };
  const jump = () => {
    const el = scrollRef.current;
    if (!el) return;
    pinned.current = true;
    el.scrollTop = el.scrollHeight;
    setShowJump(false);
  };

  return (
    <div
      className="relative flex-1 overflow-y-auto [overflow-anchor:none]"
      ref={scrollRef}
      onScroll={onScroll}
    >
      <div className="max-w-190 my-0 mx-auto pt-6 pr-6 pb-2 pl-6" ref={contentRef}>
        {hasOlder && (
          <p className="text-center">
            <Button
              type="button"
              size="sm"
              disabled={loadingOlder}
              onClick={() => {
                pinned.current = false;
                void client.loadOlder(props.threadId);
              }}
            >
              {loadingOlder ? t("thread.loadingOlder") : t("thread.loadOlder")}
            </Button>
          </p>
        )}
        {rolledBack > 0 && (
          <p className="text-center">
            <Button
              type="button"
              variant="link"
              size="sm"
              onClick={() => setShowRolledBack(!showRolledBack)}
            >
              {showRolledBack
                ? t("run.hideRolledBack")
                : t("run.showRolledBack", { count: rolledBack })}
            </Button>
          </p>
        )}
        {blocks.length === 0 && pendingSends.length === 0 && (
          <p className="mt-[30vh] text-center text-muted-foreground">{t("thread.empty")}</p>
        )}
        <ImageLinks value={linkImage}>
          <FileLinks value={openFile}>
            <ShellRunner value={canTerminal ? runShell : null}>
              {blocks.map((block) => (
                <RunBlock key={block.run.id} store={store} {...block} />
              ))}
            </ShellRunner>
          </FileLinks>
        </ImageLinks>
        {pendingSends.map((p) => (
          <article className="mb-6.5" key={p.commandId}>
            <div className="whitespace-pre-wrap [word-wrap:break-word] py-2 px-4 rounded-[16px] bg-message ml-auto max-w-[80%] w-[fit-content] mb-3.5 opacity-70">
              {p.text}
            </div>
            <div
              className="flex items-center justify-end gap-2 text-[12px] text-muted-foreground"
              role="status"
            >
              {p.error ? (
                <FieldError as="span">
                  {t("run.sendFailed", { reason: errorText(p.error.code) })}
                </FieldError>
              ) : (
                <Badge>{t("run.sending")}</Badge>
              )}
            </div>
          </article>
        ))}
      </div>
      {showJump && (
        <button
          type="button"
          className="sticky bottom-3 left-[100%] mr-5 flex items-center justify-center w-8.5 h-8.5 rounded-[50%] border border-border bg-card cursor-pointer [box-shadow:0_2px_8px_rgb(0_0_0_/_15%)]"
          onClick={jump}
        >
          <ArrowDown size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

function QueueBar(props: { thread: Thread; waiting: number }) {
  const client = useClient();
  if (!props.thread.queuePaused || props.waiting === 0) return null;
  return (
    <div
      className="flex items-center justify-between gap-2.5 max-w-178 w-[calc(100%_-_48px)] my-0 mx-auto py-1.5 px-3 border border-border rounded-[16px] text-[13px] bg-popover"
      role="status"
    >
      <span>{t("queue.paused", { count: props.waiting })}</span>
      <Button
        type="button"
        variant="filled"
        size="sm"
        onClick={() => void client.command("run.resumeQueue", { threadId: props.thread.id })}
      >
        {t("queue.resume")}
      </Button>
    </div>
  );
}

function Composer(props: {
  thread: Thread;
  busy: boolean;
  activeRun: RunView | null;
  canSteer: boolean;
  accepts: { images: boolean; files: boolean };
  /** The agent runs this machine's skills (decision 343). */
  hasSkills: boolean;
  draft: string;
  setDraft(text: string): void;
  /** True until the message box has taken focus once for this visit to the thread. */
  takeFocus: RefObject<boolean>;
}) {
  const client = useClient();
  const { activeRun, draft: text, setDraft: setText } = props;
  const settings = useThreadSettings(props.thread, props.busy);
  const threadId = props.thread.id;
  const steerable = props.canSteer && activeRun !== null && activeRun.stopRequestedAt === null;
  const files = useAttachmentDraft(threadId, props.accepts);
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const canSend = (text.trim().length > 0 || files.readyIds.length > 0) && !files.uploading;

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend) return;
    const message = text.trim() || t("attach.defaultText");
    setText("");
    const ids = files.readyIds;
    files.clear();
    void client.sendMessage(threadId, message, ids);
    themeEvent("sent", input.current?.closest('[data-cf="composer"]'));
  };

  const steer = () => {
    if (!canSend || !activeRun) return;
    const message = text.trim() || t("attach.defaultText");
    setText("");
    const attachmentIds = files.readyIds;
    files.clear();
    void client.command("run.steer", {
      threadId,
      runId: activeRun.id,
      text: message,
      attachmentIds: [...attachmentIds],
    });
    themeEvent("sent", input.current?.closest('[data-cf="composer"]'));
  };

  const stop = () => {
    if (!activeRun) return;
    void client.command("run.interrupt", { threadId, runId: activeRun.id });
  };
  const input = useRef<HTMLTextAreaElement>(null);
  useAction("run.stop", stop, { enabled: activeRun !== null });
  useAction("composer.focus", () => input.current?.focus());
  // Opening a thread puts the keyboard in its message box (decision 340), after its draft. Only
  // once: the board may draw the chat again. On a touch screen it would raise the keyboard.
  const { takeFocus } = props;
  useEffect(() => {
    const box = input.current;
    if (!box || !takeFocus.current) return;
    takeFocus.current = false;
    if (window.matchMedia("(pointer: coarse)").matches) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }, [takeFocus]);

  // Typing @ and part of a name offers the thread's files; a pick writes the path into the
  // message, which the agent reads as a pointer to the file (decision 210). A / that starts the
  // message offers the skills the same way (decision 361).
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const open = (word: ReturnType<typeof mentionAt>) =>
    word && word.start !== dismissed ? word : null;
  const mention = open(mentionAt(text, caret));
  const slash = props.hasSkills ? open(slashAt(text, caret)) : null;
  const mentionFiles = useMentionFiles(threadId, mention ? mention.query : null);
  const skills = useSkills(slash ? slash.query : null);
  // Never both: one word starts with an @, the other with a /.
  const offered = mention ? mentionFiles.length : slash ? skills.length : 0;
  const chosen = Math.min(active, offered - 1);
  // The caret a pick or the palette's command asks for, placed once the new text is drawn.
  const nextCaret = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the text has been drawn
  useLayoutEffect(() => {
    const at = nextCaret.current;
    if (at === null || !input.current) return;
    nextCaret.current = null;
    input.current.focus();
    input.current.setSelectionRange(at, at);
    setCaret(at);
  }, [text]);
  const pick = (index: number) => {
    const file = mentionFiles[index];
    const skill = skills[index];
    const next =
      mention && file
        ? insertMention(text, mention, caret, file)
        : slash && skill
          ? insertSkill(text, slash, caret, skill)
          : null;
    if (!next) return;
    nextCaret.current = next.caret;
    setActive(0);
    setText(next.text);
  };
  useAction("composer.mention", () => {
    const at = input.current?.selectionStart ?? text.length;
    const before = text.slice(0, at);
    const word = before === "" || /\s$/.test(before) ? "@" : " @";
    setDismissed(null);
    nextCaret.current = at + word.length;
    setText(before + word + text.slice(at));
  });
  useAction(
    "composer.skill",
    () => {
      setDismissed(null);
      setActive(0);
      // A skill already begun is chosen again; any other message goes after the new one.
      const rest = text
        .trimStart()
        .replace(/^\/[\w:.-]*(?=\s|$)/, "")
        .trimStart();
      const next = rest ? `/ ${rest}` : "/";
      if (next !== text) {
        nextCaret.current = 1;
        setText(next);
        return;
      }
      // The same text is not drawn anew, so the caret is placed here.
      input.current?.focus();
      input.current?.setSelectionRange(1, 1);
      setCaret(1);
    },
    { enabled: props.hasSkills },
  );

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (offered > 0 && !event.nativeEvent.isComposing) {
      const move = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (move !== 0) {
        event.preventDefault();
        setActive((chosen + move + offered) % offered);
        return;
      }
      if ((event.key === "Enter" || event.key === "Tab") && !event.shiftKey) {
        event.preventDefault();
        pick(chosen);
        return;
      }
    }
    const word = mention ?? slash;
    if (event.key === "Escape" && word) {
      // Escape closes the list for this word only; it does not stop the run.
      event.preventDefault();
      setDismissed(word.start);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if ((event.ctrlKey || event.metaKey) && steerable) steer();
      else submit();
    }
    if (event.key === "Escape" && activeRun && !text) stop();
  };

  return (
    <form
      className="mx-auto my-0 w-full max-w-190 px-6 pt-2 pb-4"
      onSubmit={submit}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        setDragging(false);
        void files.add([...e.dataTransfer.files]);
      }}
    >
      <div
        data-cf="composer"
        className={cn(
          "@container relative flex flex-col rounded-[16px] border border-border bg-(--composer) focus-within:border-muted-foreground",
          dragging && "outline-2 outline-offset-2 outline-dashed outline-primary",
        )}
      >
        {offered > 0 && mention && (
          <MentionMenu files={mentionFiles} active={chosen} onPick={pick} onHover={setActive} />
        )}
        {offered > 0 && slash && (
          <SkillMenu skills={skills} active={chosen} onPick={pick} onHover={setActive} />
        )}
        {settings?.header}
        <AttachmentChips className="px-4 mt-2.5 mb-0" items={files.items} onRemove={files.remove} />
        <textarea
          ref={input}
          onPaste={(e) => {
            if (e.clipboardData.files.length > 0) {
              e.preventDefault();
              void files.add([...e.clipboardData.files]);
            }
          }}
          className="block w-full resize-none px-4 pt-3 pb-1.5 border-0 outline-none bg-transparent text-foreground [font:inherit] placeholder:text-muted-foreground"
          aria-label={t("composer.label")}
          placeholder={t("composer.placeholder")}
          value={text}
          rows={Math.min(8, Math.max(2, text.split("\n").length))}
          aria-autocomplete="list"
          aria-controls={offered > 0 ? COMPLETION_MENU_ID : undefined}
          aria-activedescendant={offered > 0 ? completionOptionId(chosen) : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setActive(0);
            // A word dismissed with Escape stays closed until another one is begun.
            const { value, selectionStart } = e.target;
            const word = mentionAt(value, selectionStart) ?? slashAt(value, selectionStart);
            if (word?.start !== dismissed) {
              setDismissed(null);
            }
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
        />
        <div data-cf="composer-bar" className="flex items-center gap-1 px-2.5 pt-0.5 pb-2">
          {(props.accepts.images || props.accepts.files) && (
            <>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files) void files.add([...e.target.files]);
                  e.target.value = "";
                }}
              />
              <Button
                type="button"
                variant="filled"
                size="icon"
                data-cf="attach"
                className="composer-attach size-7.5"
                aria-label={t("attach.add")}
                title={t("attach.add")}
                onClick={() => picker.current?.click()}
              >
                <Paperclip size={16} aria-hidden="true" />
              </Button>
            </>
          )}
          {settings?.access}
          <span className="ml-auto flex items-center gap-1.5 flex-none">
            {steerable && (
              <Button
                type="button"
                variant="filled"
                size="sm"
                className="inline-flex items-center gap-1.5 px-2 h-7"
                aria-label={t("composer.steer")}
                disabled={!canSend}
                onClick={steer}
                title={t("composer.steerHint", { keys: formatShortcut("Mod+Enter") })}
              >
                <CornerDownRight size={14} aria-hidden="true" />
                <span className="hidden @[22rem]:block">{t("composer.steer")}</span>
              </Button>
            )}
            {activeRun && (
              <button
                type="button"
                className="inline-flex items-center justify-center flex-none size-7.5 border-0 rounded-[50%] cursor-pointer [transition:opacity_120ms] disabled:cursor-default bg-destructive-surface text-destructive disabled:opacity-50"
                onClick={stop}
                disabled={activeRun.stopRequestedAt !== null}
                aria-label={
                  activeRun.stopRequestedAt !== null ? t("composer.stopping") : t("composer.stop")
                }
                title={
                  activeRun.stopRequestedAt !== null ? t("composer.stopping") : t("composer.stop")
                }
              >
                <Square size={12} aria-hidden="true" fill="currentColor" />
              </button>
            )}
            <button
              type="submit"
              data-cf="send"
              className="inline-flex items-center justify-center flex-none size-7.5 border-0 rounded-[50%] cursor-pointer [transition:opacity_120ms] disabled:cursor-default bg-foreground text-card disabled:bg-secondary disabled:text-muted-foreground"
              disabled={!canSend}
              aria-label={props.busy ? t("composer.queue") : t("composer.send")}
              title={props.busy ? t("composer.queue") : t("composer.send")}
            >
              <ArrowUp size={17} aria-hidden="true" />
            </button>
          </span>
        </div>
      </div>
    </form>
  );
}

/**
 * Tells themes what the open thread is doing (decision 376): its state, and the moments it is
 * opened, finishes a turn, fails one or asks for something.
 */
function useThemeMoments(store: Store, threadId: ThreadId, status: ThreadStatus | null) {
  const lastRun = useStore(store, (s) =>
    Object.values(s.runs).reduce<RunView | null>(
      (a, r) => (a && a.ordinal > r.ordinal ? a : r),
      null,
    ),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: once each time another thread opens.
  useEffect(() => {
    themeEvent("opened");
  }, [threadId]);
  useEffect(() => {
    themeState(status);
  }, [status]);
  useEffect(() => () => themeState(null), []);
  // Only a change seen on screen is a moment: what was already so when the thread opened is not.
  const seen = useRef<{ thread: ThreadId; run: string | null; status: string | null } | null>(null);
  const runKey = lastRun ? `${lastRun.id}:${lastRun.status}` : null;
  useEffect(() => {
    const before = seen.current;
    seen.current = { thread: threadId, run: runKey, status };
    if (!before || before.thread !== threadId) return;
    const chat = document.querySelector('[data-module="chat"]');
    if (runKey !== before.run && lastRun) {
      if (lastRun.status === "completed") themeEvent("replied", chat);
      if (lastRun.status === "failed") themeEvent("failed", chat);
    }
    if (status !== before.status && status === "needs-input") themeEvent("asked", chat);
  }, [threadId, runKey, status, lastRun]);
}

function ThreadView(props: { store: Store; threadId: ThreadId }) {
  const status = useStore(props.store, (s) => s.status);
  const thread = useStore(props.store, (s) => s.thread);
  const projectName = useShell((s) => {
    const project = thread ? s.projects[thread.projectId] : undefined;
    return project ? projectLabel(project) : undefined;
  });
  const instance = useShell((s) => s.instances.find((i) => i.id === thread?.instanceId));
  const activeRun = useStore(
    props.store,
    (s) => Object.values(s.runs).find((r) => ACTIVE.has(r.status)) ?? null,
  );
  const waiting = useStore(
    props.store,
    (s) => Object.values(s.runs).filter((r) => r.status === "queued").length,
  );
  const returned = useStore(props.store, (s) => s.returnedText);
  useThemeMoments(props.store, props.threadId, thread?.status ?? null);
  const client = useClient();
  const slot = useTopbarSlot((s) => s.el);
  // The draft outlives a visit to another thread or a reload (decision 317).
  const [draft, setDraft] = useState(() => readDraft(props.threadId).text);
  useEffect(() => writeDraft(props.threadId, { text: draft }), [props.threadId, draft]);
  const takeFocus = useRef(true);
  // One board for every thread replaces fixed panels (decisions 182, 190).
  const { board, change: changeBoard, failed: boardFailed } = useBoard();
  const boardRef = useRef(board);
  boardRef.current = board;
  const [drawer, setDrawer] = useState<RevealKind | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const arranging = useArranging((s) => s.on);
  const setArranging = useArranging((s) => s.set);
  useEffect(() => () => useArranging.getState().set(false), []);
  const [narrow, setNarrow] = useState(false);
  const canRun = useCan("run");
  const canArrange = canRun && !narrow;
  const stopArranging = useCallback(() => setArranging(false), [setArranging]);
  // The Add bar and the board are siblings: a module dragged from one is taken up by the other.
  const adder = useRef<StartAdding | null>(null);
  const reveal = useCallback(
    (kind: RevealKind) => {
      const current = boardRef.current;
      const tile = current.tiles.find((t) => t.modules.some((m) => m.kind === kind));
      if (!tile) {
        setDrawer(kind);
        return;
      }
      setDrawer(null);
      useArtifacts.getState().close();
      // A module on a side this device hides comes back with its side.
      const side = sideOf(current, tile.id);
      if (side) useSides.getState().show(side);
      // And a folded tile opens.
      useFolds.getState().open(tile.id);
      const index = tile.modules.findIndex((m) => m.kind === kind);
      if (index !== tile.active) changeBoard(setActive(current, tile.id, index));
      setFlash(tile.id);
      window.setTimeout(() => setFlash((f) => (f === tile.id ? null : f)), 600);
    },
    [changeBoard],
  );
  const [diffTarget, setDiffTarget] = useState<DiffTarget>({ kind: "uncommitted" });
  const [rollback, setRollback] = useState<{ run: RunView; edit: string | null } | null>(null);
  const [terminalFocus, setTerminalFocus] = useState<WorkspaceUi["terminalFocus"]>(null);
  const [hooksOpen, setHooksOpen] = useState(false);
  const [gitVersion, setGitVersion] = useState(0);
  const canTerminal = useCan("terminal");
  const ui: WorkspaceUi = useMemo(
    () => ({
      threadId: props.threadId,
      store: props.store,
      reveal,
      diffTarget,
      showDiff(target) {
        setDiffTarget(target);
        reveal("changes");
      },
      showTerminal(id) {
        reveal("terminal");
        setTerminalFocus((current) => ({ id: id ?? null, version: (current?.version ?? 0) + 1 }));
      },
      terminalFocus,
      showPreview(url) {
        reveal("preview");
        if (url) void client.command("thread.setPreview", { threadId: props.threadId, url });
      },
      openRollback: (run, edit) => setRollback({ run, edit: edit ?? null }),
      openHooks: () => setHooksOpen(true),
      gitVersion,
      bumpGit: () => setGitVersion((v) => v + 1),
      appendToDraft: (text) =>
        setDraft((current) => (current.trim() ? `${current.trimEnd()}\n\n${text}` : text)),
      replaceDraft: setDraft,
    }),
    [client, props.threadId, props.store, reveal, diffTarget, terminalFocus, gitVersion],
  );

  // Shown in a focused window: the thread is read (03, unread).
  const unread =
    thread !== null &&
    thread !== undefined &&
    thread.attentionAt !== null &&
    (thread.lastReadAt ?? 0) < thread.attentionAt;
  useEffect(() => {
    if (!unread) return;
    const mark = () => {
      if (document.visibilityState === "visible" && document.hasFocus()) {
        void client.command("thread.markRead", { threadId: props.threadId });
      }
    };
    mark();
    window.addEventListener("focus", mark);
    document.addEventListener("visibilitychange", mark);
    return () => {
      window.removeEventListener("focus", mark);
      document.removeEventListener("visibilitychange", mark);
    };
  }, [unread, client, props.threadId]);

  // The thread's buttons, in the palette and on shortcuts too (S71).
  const workspaceReady = !thread?.worktree || thread.worktree.state === "ready";
  useAction("terminal.toggle", () => ui.showTerminal(), {
    enabled: canTerminal && workspaceReady,
  });
  useAction("panel.diff", () => reveal("changes"), { enabled: workspaceReady });
  useAction("panel.files", () => reveal("files"), { enabled: workspaceReady });
  useAction("panel.preview", () => reveal("preview"), { enabled: workspaceReady });
  // A page set from elsewhere (an agent's tool, another device) brings the preview forward.
  // The page the thread had when it opened is not news: only a later change brings it forward.
  const previewUrl = thread ? thread.previewUrl : undefined;
  const seenPreview = useRef(previewUrl);
  useEffect(() => {
    if (seenPreview.current === undefined) seenPreview.current = previewUrl;
    if (previewUrl === seenPreview.current) return;
    seenPreview.current = previewUrl;
    if (previewUrl) reveal("preview");
  }, [previewUrl, reveal]);
  useAction("board.arrange", () => setArranging(!useArranging.getState().on), {
    enabled: canArrange,
  });
  useAction("board.addModule", () => setArranging(true), { enabled: canArrange });
  useAction("board.layoutTiles", () => applyLayout("tiles", changeBoard), { enabled: canArrange });
  useAction("board.layoutPanes", () => applyLayout("panes", changeBoard), { enabled: canArrange });
  useAction("board.layoutColumns", () => applyLayout("columns", changeBoard), {
    enabled: canArrange,
  });
  useAction("board.reset", () => applyLayout("reset", changeBoard), { enabled: canArrange });
  const listingModules = useYourModules((s) => s.open);
  useAction("board.yourModules", () => useYourModules.getState().set(true));
  const hiddenSides = useSides((s) => s.hidden);
  // Without the projects module the app's own sidebar is on the left, and hides with that side.
  const sides = sidesOf(board);
  const hasProjects = board.tiles.some((tile) => tile.modules.some((m) => m.kind === "projects"));
  useSideActions({ ...sides, left: sides.left || !hasProjects }, arranging && canArrange);
  const moveMenu = useThreadAdminActions(thread);
  const settle = useSettleThread();
  useAction("thread.settle", () => thread && settle(thread), {
    enabled: thread !== null && thread !== undefined,
  });
  useAction("thread.rename", () => thread && void renameThread(client, thread), {
    enabled: thread !== null && thread !== undefined,
  });
  const canRetitle = useShell(
    (s) => s.instances.find((i) => i.id === thread?.instanceId)?.capabilities.oneShot === true,
  );
  useAction("thread.regenerateTitle", () => void regenerateTitle(client, props.threadId), {
    enabled: canRetitle && thread !== null && thread !== undefined,
  });
  useAction(
    "thread.pin",
    () =>
      void client.command("thread.setPinned", {
        threadId: props.threadId,
        pinned: !thread?.pinned,
      }),
    { enabled: thread !== null && thread !== undefined },
  );
  const lastRun = useStore(props.store, (s) =>
    Object.values(s.runs)
      .filter((r) => r.rolledBackAt === null)
      .reduce<RunView | null>((a, r) => (a && a.ordinal > r.ordinal ? a : r), null),
  );
  const retryable =
    lastRun !== null && (lastRun.status === "failed" || lastRun.status === "interrupted");
  useAction("run.retry", () => lastRun && void client.command("run.retry", { runId: lastRun.id }), {
    enabled: retryable && !activeRun,
  });
  const elsewhere = useRetryElsewhere(lastRun, thread?.instanceId);
  useAction("run.retryOnAccount", elsewhere.go, {
    enabled: elsewhere.target !== null && !activeRun,
  });

  // Artifacts open beside the chat and stand in for the board (decision 360), except while the
  // board is being arranged.
  const showArtifacts = useArtifacts((s) => s.threadId === props.threadId) && !arranging;
  const items = useStore(props.store, (s) => s.items);
  const saved = useMemo(() => savedVersions(items), [items]);
  const latest = saved.at(-1);
  useAction("artifact.open", () => latest && useArtifacts.getState().open(props.threadId, latest), {
    enabled: latest !== undefined,
  });
  // One saved while the thread is on screen shows by itself; older ones wait for a click. Pages of
  // older history come in before what is known, so only what follows it is new.
  const seenArtifacts = useRef<number | null>(null);
  useEffect(() => {
    if (status !== "ready") return;
    const pages = Object.values(items).filter((item) => item.kind === "page");
    const before = seenArtifacts.current;
    seenArtifacts.current = pages.reduce((n, item) => Math.max(n, item.sequence), before ?? -1);
    if (before === null) return;
    const fresh = Object.fromEntries(
      pages.filter((item) => item.sequence > before).map((item) => [item.id, item]),
    );
    for (const artifact of savedVersions(fresh)) {
      useArtifacts.getState().arrived(props.threadId, artifact);
    }
  }, [status, items, props.threadId]);

  // A cancelled queued message comes back to the composer (S11).
  const seen = useRef(returned.length);
  useEffect(() => {
    if (returned.length > seen.current) {
      const last = returned.at(-1);
      if (last) setDraft((current) => (current ? `${current}\n${last.text}` : last.text));
    }
    seen.current = returned.length;
  }, [returned]);

  if (status === "missing")
    return (
      <div className="m-auto max-w-110 p-6 text-center text-muted-foreground">
        {t("thread.missing")}
      </div>
    );
  if (!thread)
    return (
      <div className="m-auto max-w-110 p-6 text-center text-muted-foreground">
        {t("thread.loading")}
      </div>
    );
  const worktreeReady = !thread.worktree || thread.worktree.state === "ready";
  const busy = activeRun !== null || waiting > 0;
  const moduleContext: ModuleContext = {
    ui,
    thread,
    instance,
    worktreeReady,
    chatHead: (
      <span className="ml-1.5 flex min-w-0 flex-1 items-center gap-2 border-l border-border pl-3 text-[13px]">
        <StatusDot status={thread.status} />
        {projectName && (
          <>
            <span className="text-muted-foreground whitespace-nowrap">{projectName}</span>
            <span className="text-idle" aria-hidden="true">
              /
            </span>
          </>
        )}
        <PageTitle className="text-[13px]">{thread.title}</PageTitle>
        {thread.worktree?.state === "ready" && thread.worktree.branch && (
          <Badge title={thread.worktree.path}>
            {t("git.worktree", { branch: thread.worktree.branch })}
          </Badge>
        )}
      </span>
    ),
    chat: (
      <div className="flex flex-col flex-1 min-w-0 min-h-0">
        <Timeline store={props.store} threadId={props.threadId} />
        <QueueBar thread={thread} waiting={waiting} />
        <Composer
          thread={thread}
          busy={busy}
          activeRun={activeRun}
          canSteer={instance?.capabilities.steer === true}
          accepts={instance?.capabilities.attachments ?? { images: false, files: false }}
          hasSkills={instance?.kind === "claude"}
          draft={draft}
          setDraft={setDraft}
          takeFocus={takeFocus}
        />
      </div>
    ),
  };
  const onBoard = new Set(board.tiles.flatMap((tile) => tile.modules.map((m) => m.kind)));
  return (
    <WorkspaceContext.Provider value={ui}>
      <DraftContext.Provider value={setDraft}>
        <div className="flex min-h-0 w-full flex-col">
          {slot &&
            createPortal(
              <>
                {/* Settling is in the thread's menu in the sidebar and the palette. */}
                <span className="flex-1" />
                {!onBoard.has("usage") && <LimitMeters instance={instance} compact />}
              </>,
              slot,
            )}
          {thread.worktree?.state === "creating" && thread.worktree.branch && (
            <div
              className="flex items-center justify-between gap-2.5 max-w-178 w-[calc(100%_-_48px)] my-0 mx-auto py-1.5 px-3 border border-border rounded-[10px] text-[13px] bg-[color-mix(in_srgb,var(--accent)_8%,var(--card))]"
              role="status"
            >
              {t("thread.worktreeCreating")}
            </div>
          )}
          {thread.worktree?.state === "failed" && (
            <div
              className="flex items-center justify-between gap-2.5 max-w-178 w-[calc(100%_-_48px)] my-0 mx-auto py-1.5 px-3 border border-border rounded-[10px] text-[13px] bg-[color-mix(in_srgb,var(--accent)_8%,var(--card))] text-destructive"
              role="alert"
            >
              {t(thread.worktree.branch ? "thread.worktreeFailed" : "thread.folderFailed", {
                error: thread.worktree.error ?? "",
              })}
            </div>
          )}
          {listingModules && (
            <Suspense fallback={null}>
              <YourModules />
            </Suspense>
          )}
          {arranging && canArrange && (
            <Suspense fallback={null}>
              <ArrangeBar
                board={board}
                change={changeBoard}
                onDrag={(kind, pointer) => adder.current?.(kind, pointer)}
                onDone={stopArranging}
              />
            </Suspense>
          )}
          {boardFailed && (
            <div
              className="flex items-center justify-between gap-2.5 max-w-178 w-[calc(100%_-_48px)] my-0 mx-auto py-1.5 px-3 border border-border rounded-[10px] text-[13px] bg-[color-mix(in_srgb,var(--accent)_8%,var(--card))] text-destructive"
              role="alert"
            >
              {t("board.saveFailed", { error: boardFailed })}
            </div>
          )}
          <div className="flex min-h-0 flex-1 overflow-hidden max-[900px]:relative">
            {showArtifacts ? (
              <Suspense fallback={null}>
                <ArtifactView ctx={moduleContext} saved={saved.length} />
              </Suspense>
            ) : (
              <Board
                board={board}
                change={changeBoard}
                ctx={moduleContext}
                flash={flash}
                arranging={arranging && canArrange}
                hidden={hiddenSides}
                editable={canRun}
                adder={adder}
                onNarrow={setNarrow}
              />
            )}
            {drawer && (
              <aside
                className="flex min-h-0 w-95 min-w-60 max-w-1/2 resize-x flex-col overflow-hidden border-l border-border [direction:rtl] *:[direction:ltr] max-[900px]:absolute max-[900px]:inset-y-0 max-[900px]:right-0 max-[900px]:z-5 max-[900px]:w-[min(380px,90vw)] max-[900px]:max-w-none max-[900px]:bg-card"
                aria-label={moduleTitle(drawer)}
              >
                <div className="flex items-center gap-0.5 py-1 px-2 border-b border-border">
                  <span className={TILE_TITLE}>{moduleTitle(drawer)}</span>
                  <span className="flex-1" />
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={() => {
                      changeBoard(
                        addModule(board, drawer, { tile: newId("t"), module: newId("m") }),
                      );
                      setDrawer(null);
                    }}
                  >
                    {t("board.drawer.add")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("panel.close")}
                    onClick={() => setDrawer(null)}
                  >
                    <X size={14} aria-hidden="true" />
                  </Button>
                </div>
                <div className="flex-1 overflow-auto min-h-0">
                  <ModuleBody module={{ id: "drawer", kind: drawer }} ctx={moduleContext} />
                </div>
              </aside>
            )}
          </div>
        </div>
        {rollback && (
          <RollbackDialog
            ui={ui}
            run={rollback.run}
            edit={rollback.edit}
            onClose={() => setRollback(null)}
          />
        )}
        {hooksOpen && <HooksDialog ui={ui} onClose={() => setHooksOpen(false)} />}
        {moveMenu}
      </DraftContext.Provider>
    </WorkspaceContext.Provider>
  );
}

/**
 * Deleting the open thread, from the palette (decision 203): worktree cleanup refuses uncommitted
 * changes unless forced. Also making a thread without a project a project, or moving it to one;
 * the returned menu lists the projects to move to, when the palette asked for it.
 */
function useThreadAdminActions(thread: Thread | null | undefined) {
  const client = useClient();
  const navigate = useNavigate();
  async function remove() {
    if (thread && (await deleteThread(client, thread))) await navigate({ to: "/" });
  }
  useAction("thread.delete", () => void remove(), {
    enabled: thread !== null && thread !== undefined,
  });
  // A thread without a project can become one, once its folder is there (decision 314).
  const admin = useCan("admin");
  const scratch = useShell((s) =>
    thread ? s.projects[thread.projectId]?.scratch === true : false,
  );
  const movable = admin && scratch && thread?.worktree?.state === "ready";
  useAction("thread.promote", () => thread && void promoteThread(client, thread), {
    enabled: movable,
  });
  // The palette has no pointer: the list of projects opens under the page's top edge.
  const projects = useShell((s) => s.projects);
  const [moveAt, setMoveAt] = useState<{ x: number; y: number } | null>(null);
  const items = thread && movable ? moveThreadItems(client, thread, projects) : [];
  useAction("thread.move", () => setMoveAt({ x: window.innerWidth / 2, y: 96 }), {
    enabled: items.length > 0,
  });
  return moveAt && items.length > 0 ? (
    <ContextMenu
      at={moveAt}
      label={t("thread.moveTo")}
      items={items}
      onClose={() => setMoveAt(null)}
    />
  ) : null;
}

export function ThreadPage() {
  const { threadId } = useParams({ from: "/thread/$threadId" });
  const id = threadId as ThreadId;
  const store = useThreadStore(id);
  const loaded = useOpened(store);
  // The thread on screen stays until the next one has loaded, so a change of thread swaps the
  // page in one step instead of passing through a bare loading page (decision 372).
  const [shown, setShown] = useState<{ id: ThreadId; store: Store } | null>(null);
  if (store && loaded && shown?.store !== store) setShown({ id, store });
  const waiting = shown !== null && shown.id !== id;
  // A thread that is slow to come (the connection is down) gets the loading page after a moment.
  const [slowFor, setSlowFor] = useState<ThreadId | null>(null);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlowFor(id), 800);
    return () => clearTimeout(timer);
  }, [waiting, id]);
  if (!shown || (waiting && slowFor === id))
    return (
      <div className="m-auto max-w-110 p-6 text-center text-muted-foreground">
        {t("thread.loading")}
      </div>
    );
  return (
    <div className="contents" inert={waiting} aria-busy={waiting}>
      <ThreadView key={shown.id} store={shown.store} threadId={shown.id} />
    </div>
  );
}

/** Whether a thread's store has its thread, or knows there is none. */
function useOpened(store: Store | null): boolean {
  const subscribe = useCallback(
    (listener: () => void) => (store ? store.subscribe(listener) : () => {}),
    [store],
  );
  return useSyncExternalStore(subscribe, () => {
    const state = store?.getState();
    return state !== undefined && (state.thread !== null || state.status === "missing");
  });
}
