import { ServiceCallError } from "@codeforge/client-runtime";
import type { DiffTarget, FilePatch, GitDiffResult, RunId } from "@codeforge/contracts";
import { ArrowLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { useStore } from "zustand";
import { Button } from "~/components/ui/button.tsx";
import { FieldActions, FieldError } from "~/components/ui/field.tsx";
import { NativeSelect, Textarea } from "~/components/ui/input.tsx";
import { cn } from "~/lib/utils.ts";
import { useCan, useClient } from "../../client.tsx";
import { errorText, formatBytes, t } from "../../i18n/t.ts";
import type { WorkspaceUi } from "./context.tsx";
import { useCall } from "./useCall.ts";

const targetKey = (target: DiffTarget) =>
  target.kind === "run" ? `run:${target.runId}` : target.kind;

interface Row {
  kind: "hunk" | "add" | "del" | "ctx";
  text: string;
  old: number | null;
  new: number | null;
}

/** A unified patch as rows with old and new line numbers. */
function parsePatch(text: string): Row[] {
  const rows: Row[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const line of text.replace(/\n$/, "").split("\n")) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      rows.push({ kind: "hunk", text: line, old: null, new: null });
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", text: line.slice(1), old: null, new: newNo++ });
    } else if (line.startsWith("-")) {
      rows.push({ kind: "del", text: line.slice(1), old: oldNo++, new: null });
    } else if (line.startsWith("\\")) {
      // "\ No newline at end of file" belongs to the line above.
    } else {
      rows.push({ kind: "ctx", text: line.slice(1), old: oldNo++, new: newNo++ });
    }
  }
  return rows;
}

/** Split view: removed lines on the left beside the lines that replaced them on the right. */
function splitRows(rows: Row[]): [Row | null, Row | null][] {
  const out: [Row | null, Row | null][] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i] as Row;
    if (row.kind === "del") {
      const dels: Row[] = [];
      const adds: Row[] = [];
      while (rows[i]?.kind === "del") dels.push(rows[i++] as Row);
      while (rows[i]?.kind === "add") adds.push(rows[i++] as Row);
      for (let n = 0; n < Math.max(dels.length, adds.length); n += 1) {
        out.push([dels[n] ?? null, adds[n] ?? null]);
      }
      continue;
    }
    out.push(row.kind === "add" ? [null, row] : [row, row]);
    i += 1;
  }
  return out;
}

const rowKey = (row: Row) => (row.new !== null ? `n${row.new}` : `o${row.old}`);
const rowClass = (row: Row | null) =>
  row === null
    ? "bg-[color-mix(in_srgb,var(--hover)_60%,transparent)]"
    : row.kind === "hunk"
      ? "text-muted-foreground"
      : row.kind === "add"
        ? "text-success"
        : row.kind === "del"
          ? "text-destructive"
          : "";
/** A changed file's mark, coloured by its change. */
const CHANGE_COLOUR: Record<string, string> = {
  added: "text-success",
  deleted: "text-destructive",
  modified: "text-warning",
  "type-changed": "text-warning",
};
/** A diff line's frame: the gutters, then the text. */
const ROW = "flex min-h-[1.4em] whitespace-pre";
/** The line numbers' and the text's frame. */
const FRAME =
  "overflow-auto bg-background px-2.5 py-2 whitespace-pre [font:12px/1.45_var(--font-code)]";

interface Comment {
  key: string;
  label: string;
  text: string;
}

function CommentBox(props: { onSave(text: string): void; onCancel(): void }) {
  const [text, setText] = useState("");
  return (
    <div className="mt-1 mr-0 mb-2 ml-[7em] whitespace-normal">
      <Textarea
        rows={2}
        value={text}
        placeholder={t("diff.commentPlaceholder")}
        onChange={(e) => setText(e.target.value)}
        // Takes focus at once: it opens on an explicit click on the line.
        autoFocus
      />
      <FieldActions>
        <Button type="button" variant="quiet" size="sm" onClick={props.onCancel}>
          {t("rollback.cancel")}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={!text.trim()}
          onClick={() => props.onSave(text.trim())}
        >
          {t("diff.commentAdd")}
        </Button>
      </FieldActions>
    </div>
  );
}

/**
 * A file's patch, unified or split, with line numbers. Clicking a line number starts a review
 * comment on that line; comments go to the agent through the message box (10).
 */
function Patch(props: {
  text: string;
  split: boolean;
  comments: readonly Comment[];
  onComment(comment: Comment): void;
}) {
  const rows = useMemo(() => parsePatch(props.text), [props.text]);
  const [editing, setEditing] = useState<Row | null>(null);
  const labelOf = (row: Row) =>
    row.new !== null
      ? t("diff.lineLabel", { line: row.new })
      : t("diff.removedLineLabel", { line: row.old ?? 0 });
  const gutter = (row: Row | null, side: "old" | "new") => {
    const n = row ? (side === "old" ? row.old : row.new) : null;
    if (row === null || row.kind === "hunk" || n === null)
      return (
        <span className="flex-[0_0_3.5em] text-right pr-1.5 text-muted-foreground select-none [font:inherit] bg-transparent border-0" />
      );
    return (
      <button
        type="button"
        className="flex-[0_0_3.5em] text-right pr-1.5 text-muted-foreground select-none [font:inherit] bg-transparent border-0 cursor-pointer hover:text-primary hover:underline"
        title={t("diff.commentOn", { line: labelOf(row) })}
        onClick={() => setEditing(row)}
      >
        {n}
      </button>
    );
  };
  const extras = (row: Row | null) => {
    if (!row || row.kind === "hunk") return null;
    const key = rowKey(row);
    const mine = props.comments.filter((c) => c.key === key);
    return (
      <>
        {mine.map((c) => (
          <div
            key={`${c.key}-${c.text}`}
            className="mt-1 mr-0 mb-1 ml-[7em] py-1.5 px-2 [border-left:3px_solid_var(--accent)] bg-card whitespace-pre-wrap [font-family:var(--font-ui,inherit)]"
          >
            {c.text}
          </div>
        ))}
        {editing && rowKey(editing) === key && (
          <CommentBox
            onCancel={() => setEditing(null)}
            onSave={(text) => {
              props.onComment({ key, label: labelOf(row), text });
              setEditing(null);
            }}
          />
        )}
      </>
    );
  };
  if (props.split) {
    return (
      <div className={FRAME}>
        {splitRows(rows).map(([left, right], n) =>
          left?.kind === "hunk" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional and never reorder
            <div key={n} className={`${ROW} text-muted-foreground`}>
              {left.text}
            </div>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional and never reorder
            <div key={n}>
              <div className={ROW}>
                {gutter(left, "old")}
                <span
                  className={cn(
                    "flex-[1_1_50%] truncate pl-1.5",
                    rowClass(left?.kind === "add" ? null : left),
                  )}
                >
                  {left && left.kind !== "add"
                    ? `${left.kind === "del" ? "-" : " "}${left.text}`
                    : ""}
                </span>
                {gutter(right?.kind === "del" ? null : right, "new")}
                <span
                  className={cn(
                    "flex-[1_1_50%] truncate pl-1.5",
                    rowClass(right?.kind === "del" ? null : right),
                  )}
                >
                  {right && right.kind !== "del"
                    ? `${right.kind === "add" ? "+" : " "}${right.text}`
                    : ""}
                </span>
              </div>
              {extras(right && right.kind !== "del" ? right : left)}
            </div>
          ),
        )}
      </div>
    );
  }
  return (
    <div className={FRAME}>
      {rows.map((row, n) =>
        row.kind === "hunk" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional and never reorder
          <div key={n} className={`${ROW} text-muted-foreground`}>
            {row.text}
          </div>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional and never reorder
          <div key={n}>
            <div className={cn(ROW, rowClass(row))}>
              {gutter(row, "old")}
              {gutter(row, "new")}
              <span className="flex-1 pl-1.5">
                {row.kind === "add" ? "+" : row.kind === "del" ? "-" : " "}
                {row.text}
              </span>
            </div>
            {extras(row)}
          </div>
        ),
      )}
    </div>
  );
}

function FileDiff(props: {
  ui: WorkspaceUi;
  target: DiffTarget;
  path: string;
  version: number;
  onBack(): void;
}) {
  const client = useClient();
  const canEdit = useCan("files-write");
  const { data, error, loading } = useCall<FilePatch>(
    "git.diffFile",
    { threadId: props.ui.threadId, target: props.target, path: props.path },
    `${targetKey(props.target)}:${props.path}:${props.version}`,
  );
  const [split, setSplit] = useState(() => localStorage.getItem("codeforge.diffSplit") === "1");
  const [comments, setComments] = useState<Comment[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const toggleSplit = () => {
    localStorage.setItem("codeforge.diffSplit", split ? "0" : "1");
    setSplit(!split);
  };
  const send = () => {
    props.ui.appendToDraft(
      [
        t("diff.commentsHeader", { path: props.path }),
        ...comments.map((c) => `- ${c.label}: ${c.text}`),
      ].join("\n"),
    );
    setComments([]);
    setNote(t("diff.commentsSent"));
  };
  const openInEditor = async () => {
    setNote(null);
    try {
      await client.call("files.openInEditor", { threadId: props.ui.threadId, path: props.path });
    } catch (e) {
      setNote(e instanceof ServiceCallError ? `${errorText(e.code)} ${e.message}` : String(e));
    }
  };
  return (
    <div className="diff-file">
      <div className="flex items-center gap-2 py-2 px-2.5 border-b border-border sticky top-0 bg-card z-1">
        <Button
          type="button"
          variant="link"
          size="sm"
          className="inline-flex items-center gap-1.5"
          onClick={props.onBack}
        >
          <ArrowLeft size={13} aria-hidden="true" />
          {t("diff.back")}
        </Button>
        <code className="overflow-hidden text-ellipsis whitespace-nowrap text-[12px]">
          {props.path}
        </code>
        <span className="flex-1" />
        <Button type="button" variant="link" size="sm" onClick={toggleSplit}>
          {split ? t("diff.unified") : t("diff.split")}
        </Button>
        {canEdit && (
          <Button type="button" variant="link" size="sm" onClick={() => void openInEditor()}>
            {t("files.openInEditor")}
          </Button>
        )}
      </div>
      {comments.length > 0 && (
        <div className="flex items-center gap-2.5 py-2 px-2.5 border-b border-border sticky top-0 bg-card z-1">
          <span className="text-[12px]">{t("diff.commentCount", { count: comments.length })}</span>
          <Button type="button" size="sm" onClick={send}>
            {t("diff.commentsSend")}
          </Button>
        </div>
      )}
      {note && <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">{note}</p>}
      {loading && (
        <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">{t("diff.loading")}</p>
      )}
      {error && <FieldError className="m-0 py-2 px-3">{errorText(error.code)}</FieldError>}
      {data?.binary && (
        <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">
          {t("diff.binary", { size: formatBytes(data.newSize ?? data.oldSize) })}
        </p>
      )}
      {data?.tooLarge && (
        <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">
          {t("diff.tooLarge", {
            size: formatBytes(Math.max(data.newSize ?? 0, data.oldSize ?? 0)),
          })}
        </p>
      )}
      {data?.patch !== null && data?.patch !== undefined && (
        <Patch
          text={data.patch}
          split={split}
          comments={comments}
          onComment={(c) => {
            setComments((list) => [...list, c]);
            setNote(null);
          }}
        />
      )}
    </div>
  );
}

/** What git has not committed (the default), and per run and per thread diffs from checkpoints (S30). */
export function DiffView(props: { ui: WorkspaceUi }) {
  const { ui } = props;
  const runs = useStore(ui.store, (s) => s.runs);
  const messages = useStore(ui.store, (s) => s.messages);
  const version = useStore(ui.store, (s) => s.workspaceVersion) + ui.gitVersion;
  const [file, setFile] = useState<string | null>(null);
  const target = ui.diffTarget;

  const runOptions = useMemo(
    () =>
      Object.values(runs)
        .filter((r) => r.checkpointState === "captured" || r.checkpointState === "pending")
        .sort((a, b) => b.ordinal - a.ordinal)
        .map((r) => ({
          id: r.id,
          label: t("diff.scopeRun", {
            ordinal: r.ordinal,
            text: (r.userMessageId ? (messages[r.userMessageId]?.text ?? "") : "").slice(0, 40),
          }),
        })),
    [runs, messages],
  );
  const key = `${targetKey(target)}:${version}`;
  const { data, error, loading } = useCall<GitDiffResult>(
    "git.diff",
    { threadId: ui.threadId, target },
    key,
  );

  const select = (value: string) => {
    setFile(null);
    ui.showDiff(
      value === "uncommitted" || value === "thread" || value === "working"
        ? { kind: value }
        : { kind: "run", runId: value.slice(4) as RunId },
    );
  };
  if (file) {
    return (
      <FileDiff
        ui={ui}
        target={target}
        path={file}
        version={version}
        onBack={() => setFile(null)}
      />
    );
  }
  return (
    <div className="diff-view">
      <div className="flex items-center gap-2 py-2 px-2.5 border-b border-border sticky top-0 bg-card z-1">
        <NativeSelect
          size="sm"
          value={targetKey(target)}
          onChange={(e) => select(e.target.value)}
          aria-label={t("panel.changes")}
        >
          <option value="uncommitted">{t("diff.scopeUncommitted")}</option>
          <option value="thread">{t("diff.scopeThread")}</option>
          <option value="working">{t("diff.scopeWorking")}</option>
          {runOptions.map((r) => (
            <option key={r.id} value={`run:${r.id}`}>
              {r.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      {loading && !data && (
        <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">{t("diff.loading")}</p>
      )}
      {error && <FieldError className="m-0 py-2 px-3">{errorText(error.code)}</FieldError>}
      {data?.state === "pending" && (
        <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">{t("diff.pending")}</p>
      )}
      {data?.state === "unavailable" && (
        <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">{t("diff.unavailable")}</p>
      )}
      {data?.state === "ready" && data.files.length === 0 && (
        <p className="m-0 px-3 py-2 text-[12px] text-muted-foreground">
          {t(target.kind === "uncommitted" ? "diff.emptyUncommitted" : "diff.empty")}
        </p>
      )}
      {data?.state === "ready" && data.files.length > 0 && (
        <ul className="list-none m-0 py-1 px-0">
          {data.files.map((f) => (
            <li key={f.path}>
              <button
                type="button"
                className="flex items-center gap-2 w-full py-1 px-3 bg-transparent border-0 text-left cursor-pointer hover:bg-accent"
                onClick={() => setFile(f.path)}
              >
                <span
                  className={cn("w-4 text-center text-[11px] font-bold", CHANGE_COLOUR[f.change])}
                  title={t(`diff.${f.change}`)}
                >
                  {f.change.charAt(0).toUpperCase()}
                </span>
                <span className="flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[12.5px]">
                  {f.path}
                </span>
                {f.binary ? (
                  <span className="text-muted-foreground text-[12px]">{t("diff.binShort")}</span>
                ) : (
                  <span className="diff-counts text-[12px]">
                    <span className="text-success">+{f.additions}</span>{" "}
                    <span className="text-destructive">−{f.deletions}</span>
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
