import { ServiceCallError } from "@codeforge/client-runtime";
import type {
  FileCommands,
  ProjectActionIcon,
  ProjectActionId,
  ProjectActionRunResult,
  ProjectActionStatus,
  ProjectActionView,
  ProjectId,
} from "@codeforge/contracts";
import {
  Bug,
  ChevronDown,
  FlaskConical,
  Hammer,
  type LucideIcon,
  Play,
  Settings,
  SpellCheck,
} from "lucide-react";
import { type DragEvent, type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Badge } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { DropdownMenuContent, DropdownMenuItem } from "~/components/ui/dropdown-menu.tsx";
import {
  FieldActions,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldToggle,
} from "~/components/ui/field.tsx";
import { Input, NativeSelect, Textarea } from "~/components/ui/input.tsx";
import { cn } from "~/lib/utils.ts";
import { useCan, useClient, useShell } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import type { WorkspaceUi } from "./context.tsx";

const ICONS: readonly ProjectActionIcon[] = ["play", "test", "lint", "configure", "build", "debug"];
const GLYPH: Record<ProjectActionIcon, LucideIcon> = {
  play: Play,
  test: FlaskConical,
  lint: SpellCheck,
  configure: Settings,
  build: Hammer,
  debug: Bug,
};

/** Docked rows are cards with a play glyph; in the header menu they stay plain rows. */
const DOCKED_ROW =
  "rounded-md border border-[var(--card-border)] bg-background/40 hover:bg-accent hover:border-border";
const DOCKED_LABEL = "gap-3 py-2.5 px-3 text-[14px]";

/** A docked row's leading glyph: it runs, whatever the action's own icon. */
function RunGlyph() {
  return (
    <span className="inline-flex justify-center w-[1.2em] text-success" aria-hidden="true">
      <Play size={16} strokeWidth={2} />
    </span>
  );
}

/** An action's icon; a .codeforge file may name one CodeForge does not know, which plays. */
function ActionIcon(props: { icon: string | null }) {
  const Icon = GLYPH[props.icon as ProjectActionIcon] ?? Play;
  return <Icon size={14} />;
}

/** A project's actions: global ones first, then its own, each in its order (03). */
function useProjectActions(projectId: ProjectId) {
  const all = useShell((s) => s.actions);
  return useMemo(() => {
    const list = Object.values(all);
    const byOrder = (a: ProjectActionView, b: ProjectActionView) => a.sortOrder - b.sortOrder;
    return {
      global: list.filter((a) => a.projectId === null).sort(byOrder),
      own: list.filter((a) => a.projectId === projectId).sort(byOrder),
    };
  }, [all, projectId]);
}

function ActionDialog(props: {
  projectId: ProjectId;
  action: ProjectActionView | null;
  onClose(): void;
}) {
  const client = useClient();
  const { action } = props;
  const [label, setLabel] = useState(action?.label ?? "");
  const [command, setCommand] = useState(action?.command ?? "");
  const [icon, setIcon] = useState<ProjectActionIcon>(action?.icon ?? "play");
  const [everywhere, setEverywhere] = useState(action ? action.projectId === null : false);
  const [setup, setSetup] = useState(action?.runOnWorktreeCreate ?? false);
  const [onSettle, setOnSettle] = useState(action?.runOnSettle ?? false);
  const [stopOnSettle, setStopOnSettle] = useState(action?.stopOnSettle ?? false);
  const [previewUrl, setPreviewUrl] = useState(action?.previewUrl ?? "");
  const [openPreview, setOpenPreview] = useState(action?.openPreviewOnRun ?? false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const fields = {
      label: label.trim(),
      command: command.trim(),
      icon,
      runOnWorktreeCreate: setup,
      runOnSettle: onSettle,
      stopOnSettle,
      previewUrl: previewUrl.trim() || null,
      openPreviewOnRun: openPreview && previewUrl.trim() !== "",
    };
    const result = action
      ? await client.command("projectAction.update", { actionId: action.id, ...fields })
      : await client.command("projectAction.create", {
          projectId: everywhere ? null : props.projectId,
          ...fields,
        });
    if (result.status === "rejected")
      setError(result.error.message || errorText(result.error.code));
    else props.onClose();
  };
  const remove = async () => {
    if (!action || !window.confirm(t("actions.deleteConfirm", { label: action.label }))) return;
    await client.command("projectAction.delete", { actionId: action.id });
    props.onClose();
  };
  return (
    <Dialog onClose={props.onClose}>
      <DialogTitle>
        {action ? t("actions.editTitle", { label: action.label }) : t("actions.addTitle")}
      </DialogTitle>
      <FieldGroup as="form" onSubmit={(e) => void submit(e)}>
        <FieldLabel>
          {t("actions.label")}
          <Input value={label} onChange={(e) => setLabel(e.target.value)} />
        </FieldLabel>
        <FieldLabel>
          {t("actions.command")}
          <Textarea rows={2} value={command} onChange={(e) => setCommand(e.target.value)} />
        </FieldLabel>
        <FieldLabel>
          {t("actions.icon")}
          <NativeSelect value={icon} onChange={(e) => setIcon(e.target.value as ProjectActionIcon)}>
            {ICONS.map((i) => (
              <option key={i} value={i}>
                {t(`actions.icon.${i}`)}
              </option>
            ))}
          </NativeSelect>
        </FieldLabel>
        {!action && (
          <FieldToggle>
            <input
              type="checkbox"
              checked={everywhere}
              onChange={(e) => setEverywhere(e.target.checked)}
            />
            <span>{t("actions.everywhere")}</span>
          </FieldToggle>
        )}
        <FieldToggle>
          <input type="checkbox" checked={setup} onChange={(e) => setSetup(e.target.checked)} />
          <span>{t("actions.runOnWorktreeCreate")}</span>
        </FieldToggle>
        <FieldToggle>
          <input
            type="checkbox"
            checked={onSettle}
            onChange={(e) => setOnSettle(e.target.checked)}
          />
          <span>{t("actions.runOnSettle")}</span>
        </FieldToggle>
        <FieldToggle>
          <input
            type="checkbox"
            checked={stopOnSettle}
            onChange={(e) => setStopOnSettle(e.target.checked)}
          />
          <span>{t("actions.stopOnSettle")}</span>
        </FieldToggle>
        <FieldLabel>
          {t("actions.previewUrl")}
          <Input
            value={previewUrl}
            placeholder={t("actions.previewUrlPlaceholder")}
            onChange={(e) => setPreviewUrl(e.target.value)}
          />
        </FieldLabel>
        <FieldToggle>
          <input
            type="checkbox"
            checked={openPreview}
            disabled={!previewUrl.trim()}
            onChange={(e) => setOpenPreview(e.target.checked)}
          />
          <span>{t("actions.openPreviewOnRun")}</span>
        </FieldToggle>
        {error && <FieldError>{error}</FieldError>}
        <FieldActions>
          {action && (
            <Button type="button" variant="destructive" size="sm" onClick={() => void remove()}>
              {t("actions.delete")}
            </Button>
          )}
          <span className="flex-1" />
          <Button type="button" variant="quiet" onClick={props.onClose}>
            {t("rollback.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={!label.trim() || !command.trim()}>
            {t("accounts.save")}
          </Button>
        </FieldActions>
      </FieldGroup>
    </Dialog>
  );
}

/** Each action, runnable from the palette as "Run action: …" (S71). */
function PaletteEntry(props: { action: ProjectActionView; run(action: ProjectActionView): void }) {
  useAction(`projectAction.${props.action.id}`, () => props.run(props.action), {
    label: t("action.runProjectAction", { label: props.action.label }),
    keywords: props.action.command,
  });
  return null;
}

/**
 * The project's actions in the thread header (S38): click a row to run it in a terminal of the
 * thread, stop it from here or its tab, drag to reorder, edit on hover, add new ones. Docked, the
 * same list sits open in a board tile (the commands module, decision 182).
 */
export function ProjectActionsMenu(props: {
  ui: WorkspaceUi;
  projectId: ProjectId;
  docked?: boolean;
}) {
  const client = useClient();
  const admin = useCan("admin");
  const canRun = useCan("terminal");
  const { ui, projectId } = props;
  const { global, own } = useProjectActions(projectId);
  const [opened, setOpen] = useState(false);
  const docked = props.docked === true;
  const open = docked || opened;
  const [running, setRunning] = useState<ProjectActionStatus["running"]>({});
  const [fileCommands, setFileCommands] = useState<FileCommands | null>(null);
  const [editing, setEditing] = useState<ProjectActionView | "new" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState<ProjectActionId | null>(null);
  const [order, setOrder] = useState<Record<string, ProjectActionId[]>>({});

  const refresh = useCallback(() => {
    client.call("projectAction.status", { threadId: ui.threadId }).then(
      (r) => setRunning((r as ProjectActionStatus).running),
      () => {},
    );
    client.call("projectAction.fileCommands", { projectId }).then(
      (r) => setFileCommands(r as FileCommands),
      () => setFileCommands(null),
    );
  }, [client, ui.threadId, projectId]);
  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);

  const fail = (e: unknown) =>
    setProblem(e instanceof ServiceCallError ? `${errorText(e.code)} ${e.message}` : String(e));

  const run = async (action: ProjectActionView) => {
    setProblem(null);
    try {
      const { terminalId } = (await client.call("projectAction.run", {
        threadId: ui.threadId,
        actionId: action.id,
      })) as ProjectActionRunResult;
      setRunning((r) => ({ ...r, [action.id]: terminalId }));
      if (!action.background) ui.showTerminal(terminalId);
      if (action.openPreviewOnRun && action.previewUrl) ui.showPreview(action.previewUrl);
      setOpen(false);
    } catch (e) {
      fail(e);
    }
  };
  const stop = async (action: ProjectActionView) => {
    try {
      await client.call("projectAction.stop", { threadId: ui.threadId, actionId: action.id });
      refresh();
    } catch (e) {
      fail(e);
    }
  };
  const importCommand = async (name: string) => {
    try {
      await client.call("projectAction.import", { projectId, name });
    } catch (e) {
      fail(e);
    }
  };

  // Dragging reorders at once and reverts if the server refuses (07, reorder).
  const listOf = (scope: "global" | "own") => {
    const base = scope === "global" ? global : own;
    const ids = order[scope];
    if (!ids) return base;
    return ids.flatMap((id) => base.find((a) => a.id === id) ?? []);
  };
  const reorder = async (scope: "global" | "own", next: ProjectActionId[]) => {
    setOrder((o) => ({ ...o, [scope]: next }));
    const result = await client.command("projectAction.reorder", {
      projectId: scope === "global" ? null : projectId,
      orderedActionIds: next,
    });
    setOrder((o) => {
      const { [scope]: _done, ...rest } = o;
      return rest;
    });
    if (result.status === "rejected") setProblem(errorText(result.error.code));
  };
  const onDrop = (scope: "global" | "own", target: ProjectActionId) => {
    if (!dragging || dragging === target) return;
    const ids = listOf(scope).map((a) => a.id);
    if (!ids.includes(dragging)) return;
    const next = ids.filter((id) => id !== dragging);
    next.splice(next.indexOf(target), 0, dragging);
    setDragging(null);
    void reorder(scope, next);
  };
  // The keyboard way to reorder (10, a11y): Alt+Up and Alt+Down on a row.
  const nudge = (scope: "global" | "own", id: ProjectActionId, by: -1 | 1) => {
    const ids = listOf(scope).map((a) => a.id);
    const from = ids.indexOf(id);
    const to = from + by;
    if (from < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    next.splice(from, 1);
    next.splice(to, 0, id);
    void reorder(scope, next);
  };

  const glyph = (icon: string | null) =>
    docked ? (
      <RunGlyph />
    ) : (
      <span
        className="inline-flex justify-center w-[1.2em] text-muted-foreground"
        aria-hidden="true"
      >
        <ActionIcon icon={icon} />
      </span>
    );
  const row = (action: ProjectActionView, scope: "global" | "own") => {
    const live = running[action.id] !== undefined;
    return (
      <li
        key={action.id}
        className={cn(
          "group/action flex items-center gap-1.5 rounded-[6px] hover:bg-accent",
          docked && DOCKED_ROW,
          dragging === action.id && "opacity-50",
        )}
        draggable={admin || canRun}
        onDragStart={(e: DragEvent) => {
          e.dataTransfer.effectAllowed = "move";
          setDragging(action.id);
        }}
        onDragOver={(e: DragEvent) => e.preventDefault()}
        onDrop={() => void onDrop(scope, action.id)}
        onDragEnd={() => setDragging(null)}
      >
        <button
          type="button"
          className={cn(
            "flex-1 flex items-center gap-1.5 min-w-0 py-1.5 px-2 border-0 bg-transparent text-left cursor-pointer text-[13px] text-inherit",
            docked && DOCKED_LABEL,
          )}
          disabled={!canRun}
          onClick={() => void run(action)}
          onKeyDown={(e) => {
            if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
            e.preventDefault();
            nudge(scope, action.id, e.key === "ArrowUp" ? -1 : 1);
          }}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          title={`${action.command} — ${t("actions.reorderHint")}`}
        >
          {glyph(action.icon)}
          <span className="overflow-hidden text-ellipsis whitespace-nowrap">{action.label}</span>
          {action.runOnWorktreeCreate && <Badge>{t("actions.tagSetup")}</Badge>}
          {action.runOnSettle && <Badge>{t("actions.tagOnSettle")}</Badge>}
          {action.projectId === null && <Badge>{t("actions.tagGlobal")}</Badge>}
          {live && (
            <span
              className="w-2 h-2 rounded-[50%] bg-[var(--success,#3fb950)] ml-auto"
              role="img"
              aria-label={t("actions.running")}
            />
          )}
        </button>
        {live && canRun && (
          <Button type="button" variant="link" size="sm" onClick={() => void stop(action)}>
            {t("actions.stop")}
          </Button>
        )}
        {admin && (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="invisible group-focus-within/action:visible group-hover/action:visible"
            onClick={() => {
              setEditing(action);
              setOpen(false);
            }}
          >
            {t("accounts.edit")}
          </Button>
        )}
      </li>
    );
  };

  useAction("actions.open", () => setOpen(true), { enabled: !docked });
  const imported = new Set(own.map((a) => a.label));
  const fileRows = (fileCommands?.commands ?? []).filter((c) => !imported.has(c.name));
  // Docked in its module the list is plain; otherwise it opens as a menu under its button.
  const List = docked ? "div" : DropdownMenuContent;
  return (
    <span className={docked ? "block overflow-auto" : "relative inline-flex items-center gap-1.5"}>
      {canRun &&
        !docked &&
        [...global, ...own].map((a) => <PaletteEntry key={a.id} action={a} run={run} />)}
      {!docked && (
        <Button
          type="button"
          size="sm"
          className="inline-flex items-center gap-1.5"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {t("actions.title")}
          <ChevronDown size={13} aria-hidden="true" />
        </Button>
      )}
      {open && (
        <List
          className={docked ? "p-2" : "absolute top-[calc(100%+4px)] right-0 z-20 m-0 w-85"}
          role="menu"
        >
          {global.length + own.length === 0 && fileRows.length === 0 && (
            <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">{t("actions.none")}</p>
          )}
          <ul className={cn("list-none m-0 p-0", docked && "flex flex-col gap-2")}>
            {listOf("global").map((a) => row(a, "global"))}
            {listOf("own").map((a) => row(a, "own"))}
          </ul>
          {fileRows.length > 0 && (
            <ul
              className={cn(
                "list-none mt-1 mr-0 mb-0 ml-0 pt-1 pr-0 pb-0 pl-0 border-t border-border",
                docked && "mt-2 pt-2 flex flex-col gap-2",
              )}
            >
              {fileRows.map((c) => (
                <li
                  key={c.name}
                  className={cn(
                    "flex items-center gap-1.5 rounded-[6px] hover:bg-accent",
                    docked && DOCKED_ROW,
                  )}
                >
                  <span
                    className={cn(
                      "flex-1 flex items-center gap-1.5 min-w-0 py-1.5 px-2 border-0 bg-transparent text-left cursor-default text-[13px] text-inherit",
                      docked && DOCKED_LABEL,
                    )}
                    title={c.command}
                  >
                    {glyph(c.icon)}
                    <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                      {c.name}
                    </span>
                    <Badge>{t("actions.tagFile")}</Badge>
                  </span>
                  {admin && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      onClick={() => void importCommand(c.name)}
                    >
                      {t("actions.import")}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {fileCommands?.problem && <FieldError>{fileCommands.problem}</FieldError>}
          {admin && (
            <DropdownMenuItem
              onClick={() => {
                setEditing("new");
                setOpen(false);
              }}
            >
              + {t("actions.add")}
            </DropdownMenuItem>
          )}
        </List>
      )}
      {problem && (
        <FieldError as="span" role="alert">
          {problem}
        </FieldError>
      )}
      {editing && (
        <ActionDialog
          projectId={projectId}
          action={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </span>
  );
}
