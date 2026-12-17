import { ServiceCallError } from "@codeforge/client-runtime";
import type { ProjectId, TodoFiles, TodoItem, TodoList } from "@codeforge/contracts";
import { ListChecks } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useStore } from "zustand";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input, NativeSelect } from "~/components/ui/input.tsx";
import { cn } from "~/lib/utils.ts";
import { TILE_BAR } from "../../board/tile.ts";
import { useCan, useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import { Markdown } from "../Markdown.tsx";
import type { WorkspaceUi } from "./context.tsx";
import { filterTodo, withoutDone } from "./todoFilter.ts";
import { useTodoPrefs } from "./todoPrefs.ts";
import { useCall } from "./useCall.ts";

function Item(props: {
  item: TodoItem;
  id: string;
  canEdit: boolean;
  onTick(done: boolean): void;
}) {
  const { item } = props;
  return (
    <li
      className="flex items-start gap-2 py-[3px] [&>input]:mx-0 [&>input]:mt-[3px] [&>input]:mb-0 [&>input]:flex-none"
      style={{ paddingLeft: `${item.depth * 18}px` }}
    >
      {item.done === null ? (
        <span
          className="text-muted-foreground before:px-1 before:content-['•']"
          aria-hidden="true"
        />
      ) : (
        <input
          type="checkbox"
          checked={item.done}
          disabled={!props.canEdit}
          aria-labelledby={props.id}
          onChange={(e) => props.onTick(e.target.checked)}
        />
      )}
      <div
        id={props.id}
        className={cn(
          "min-w-0 wrap-anywhere [&_p]:m-0",
          item.done && "text-muted-foreground line-through",
        )}
      >
        <Markdown text={item.text} />
      </div>
    </li>
  );
}

/** The picker's value for "Open another file…". */
const OTHER = "\u0000other";

/** A field that opens any Markdown file in the folder by its path, offering those there. */
function OpenFile(props: { ui: WorkspaceUi; onOpen(file: string): void; onCancel(): void }) {
  const id = useId();
  const [path, setPath] = useState("");
  const all = useCall<TodoFiles>("todo.files", { threadId: props.ui.threadId }, "open");
  return (
    <form
      className="flex flex-1 gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (path.trim()) props.onOpen(path.trim());
      }}
    >
      <Input
        size="sm"
        tone="raised"
        autoFocus
        list={id}
        placeholder={t("todo.openPath")}
        aria-label={t("todo.openPath")}
        value={path}
        onChange={(e) => setPath(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            props.onCancel();
          }
        }}
      />
      <datalist id={id}>
        {all.data?.files.map((file) => (
          <option key={file} value={file} />
        ))}
      </datalist>
      <Button type="submit" variant="filled" size="sm" disabled={!path.trim()}>
        {t("todo.open")}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={props.onCancel}>
        {t("todo.cancel")}
      </Button>
    </form>
  );
}

/**
 * A Markdown list of the thread's folder (decisions 240, 366): its `TODO.md`, or another
 * checklist picked at the top. It shows the headings and items, a box to tick on the items that
 * have one, and a field that adds an item. The agent edits the same file, so the list is read
 * again whenever the folder changes.
 */
export function TodoPanel(props: { ui: WorkspaceUi; projectId: ProjectId }) {
  const { ui, projectId } = props;
  const client = useClient();
  const canEdit = useCan("files-write");
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const version = useStore(ui.store, (s) => s.workspaceVersion);
  // Bumped after each edit: the file is read again, and a reply from before the edit is dropped.
  const [edits, setEdits] = useState(0);
  const chosenFile = useTodoPrefs((s) => s.files[projectId] ?? null);
  const hideDone = useTodoPrefs((s) => s.hideDone);
  const [opening, setOpening] = useState(false);
  const read = useCall<TodoList>(
    "todo.read",
    { threadId: ui.threadId, file: chosenFile },
    `${version}:${edits}:${chosenFile}`,
  );
  const [list, setList] = useState<TodoList | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState(0);
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (read.data) setList(read.data);
  }, [read.data]);
  // A list that has gone from this folder (deleted, or another worktree) gives way to TODO.md.
  useEffect(() => {
    if (read.error?.code === "not_found" && chosenFile !== null) {
      useTodoPrefs.getState().choose(projectId, null);
    }
  }, [read.error, chosenFile, projectId]);
  const pick = (file: string | null) => {
    setOpening(false);
    setChosen(0);
    setQuery("");
    setProblem(null);
    useTodoPrefs.getState().choose(projectId, file);
  };
  useAction("todo.add", () => input.current?.focus(), { enabled: canEdit });

  const change = async (method: string, params: Record<string, unknown>): Promise<boolean> => {
    setProblem(null);
    try {
      setList(
        (await client.call(method, {
          threadId: ui.threadId,
          file: chosenFile,
          ...params,
        })) as TodoList,
      );
      ui.bumpGit();
      return true;
    } catch (e) {
      setProblem(e instanceof ServiceCallError ? errorText(e.code) : String(e));
      return false;
    } finally {
      setEdits((n) => n + 1);
    }
  };
  const sections = list?.sections ?? [];
  const hasItems = sections.some((section) => section.items.length > 0);
  const hasDone = sections.some((section) => section.items.some((item) => item.done === true));
  useAction("todo.search", () => searchInput.current?.focus(), { enabled: hasItems });
  useAction("todo.hideDone", () => useTodoPrefs.getState().toggleDone(), {
    enabled: list !== null,
  });
  useAction("todo.openFile", () => setOpening(true), { enabled: list !== null });
  const visible = hideDone ? withoutDone(sections) : sections;
  const searching = hasItems && query.trim() !== "";
  const shown = searching ? filterTodo(visible, query) : visible;
  // The lists to pick from: the one shown is always there, TODO.md even before it exists.
  const files = list ? (list.file === null ? ["", ...list.files] : list.files) : [];
  // The section is kept by its place: an added item moves the headings below it down a line.
  const target = sections[Math.min(chosen, sections.length - 1)];
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const entry = text.trim();
    if (!entry || adding) return;
    setAdding(true);
    if (await change("todo.add", { text: entry, section: target?.line ?? null })) setText("");
    setAdding(false);
  };

  return (
    <div className="flex flex-col">
      {list && (
        <div className={cn(TILE_BAR, "flex-wrap")}>
          {opening ? (
            <OpenFile ui={ui} onOpen={pick} onCancel={() => setOpening(false)} />
          ) : (
            <>
              <NativeSelect
                size="sm"
                tone="raised"
                className="w-auto max-w-[45%]"
                aria-label={t("todo.file")}
                value={list.file ?? ""}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value === OTHER) setOpening(true);
                  else pick(value === "" ? null : value);
                }}
              >
                {files.map((file) => (
                  <option key={file} value={file}>
                    {file || "TODO.md"}
                  </option>
                ))}
                <option value={OTHER}>{t("todo.otherFile")}</option>
              </NativeSelect>
              {hasItems && (
                <Input
                  ref={searchInput}
                  size="sm"
                  tone="raised"
                  type="search"
                  className="min-w-32 flex-1"
                  placeholder={t("todo.search")}
                  aria-label={t("todo.search")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && query) {
                      e.stopPropagation();
                      setQuery("");
                    }
                  }}
                />
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="ml-auto aria-pressed:bg-secondary aria-pressed:text-foreground"
                aria-pressed={hideDone}
                aria-label={t("todo.hideDone")}
                title={t("todo.hideDone")}
                onClick={() => useTodoPrefs.getState().toggleDone()}
              >
                <ListChecks size={14} aria-hidden="true" />
              </Button>
            </>
          )}
        </div>
      )}
      <div className="flex-1 min-h-0 overflow-auto py-1.5 px-3 text-[13px]">
        {read.error && <FieldError>{errorText(read.error.code)}</FieldError>}
        {problem && <FieldError role="alert">{problem}</FieldError>}
        {list && list.file === null && (
          <p className="text-muted-foreground text-[12px]">
            {t(canEdit ? "todo.noneAdd" : "todo.none")}
          </p>
        )}
        {list?.file && !hasItems && (
          <p className="text-muted-foreground text-[12px]">
            {t("todo.empty", { file: list.file })}
          </p>
        )}
        {hideDone && hasDone && !searching && !visible.some((x) => x.items.length > 0) && (
          <p className="text-muted-foreground text-[12px]">{t("todo.allDone")}</p>
        )}
        {searching && shown.length === 0 && (
          <p className="text-muted-foreground text-[12px]">{t("todo.noMatches")}</p>
        )}
        {shown.map((section) => (
          <section key={section.line ?? -1}>
            {section.title !== null && (
              <h3 className="text-[12px] text-muted-foreground mt-2 mr-0 mb-0 ml-0">
                {section.title}
              </h3>
            )}
            <ul className="list-none m-0 py-1 px-0">
              {section.items.map((item) => (
                <Item
                  key={item.line}
                  item={item}
                  id={`${id}-${item.line}`}
                  canEdit={canEdit}
                  onTick={(done) =>
                    void change("todo.setDone", { line: item.line, raw: item.raw, done })
                  }
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {canEdit && list && (
        <form className="flex gap-2 px-3 py-2 border-t border-border" onSubmit={(e) => void add(e)}>
          <Input
            ref={input}
            size="sm"
            tone="raised"
            placeholder={t("todo.add")}
            aria-label={t("todo.add")}
            maxLength={500}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {sections.length > 1 && (
            <NativeSelect
              size="sm"
              tone="raised"
              className="w-auto max-w-[40%]"
              aria-label={t("todo.addTo")}
              value={Math.min(chosen, sections.length - 1)}
              onChange={(e) => setChosen(Number(e.target.value))}
            >
              {sections.map((section, index) => (
                <option key={section.line ?? -1} value={index}>
                  {section.title ?? t("todo.top")}
                </option>
              ))}
            </NativeSelect>
          )}
          <Button type="submit" variant="filled" size="sm" disabled={adding || !text.trim()}>
            {t("todo.addButton")}
          </Button>
        </form>
      )}
    </div>
  );
}
