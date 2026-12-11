import { ServiceCallError } from "@codeforge/client-runtime";
import type {
  FileEntry,
  FilesListResult,
  FilesReadResult,
  FilesSearchResult,
} from "@codeforge/contracts";
import { ArrowLeft, ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { useStore } from "zustand";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { useCan, useClient } from "../../client.tsx";
import { errorText, formatBytes, t } from "../../i18n/t.ts";
import type { WorkspaceUi } from "./context.tsx";
import { useCall } from "./useCall.ts";

function Folder(props: {
  ui: WorkspaceUi;
  dir: string;
  depth: number;
  version: number;
  onOpen(path: string): void;
}) {
  const { data, error } = useCall<FilesListResult>(
    "files.list",
    { threadId: props.ui.threadId, dir: props.dir },
    `${props.dir}:${props.version}`,
  );
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (error) return <FieldError className="py-1 px-3">{errorText(error.code)}</FieldError>;
  if (!data) return null;
  if (data.entries.length === 0 && props.depth === 0) {
    return <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">{t("files.empty")}</p>;
  }
  const row = (entry: FileEntry) => {
    const pad = { paddingLeft: `${10 + props.depth * 14}px` };
    if (entry.kind === "dir") {
      const expanded = open[entry.path] === true;
      return (
        <li key={entry.path}>
          <button
            type="button"
            className="flex items-center gap-2 w-full py-1 px-3 bg-transparent border-0 text-left cursor-pointer hover:bg-accent"
            style={pad}
            aria-expanded={expanded}
            onClick={() => setOpen({ ...open, [entry.path]: !expanded })}
          >
            <span className="inline-flex w-3 text-muted-foreground" aria-hidden="true">
              {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </span>
            <span className={entry.ignored ? "text-muted-foreground" : ""}>{entry.name}</span>
            {entry.ignored && !expanded && (
              <span className="text-muted-foreground text-[12px]"> · {t("files.ignored")}</span>
            )}
          </button>
          {expanded && (
            <Folder
              ui={props.ui}
              dir={entry.path}
              depth={props.depth + 1}
              version={props.version}
              onOpen={props.onOpen}
            />
          )}
        </li>
      );
    }
    return (
      <li key={entry.path}>
        <button
          type="button"
          className="flex items-center gap-2 w-full py-1 px-3 bg-transparent border-0 text-left cursor-pointer hover:bg-accent"
          style={pad}
          onClick={() => props.onOpen(entry.path)}
        >
          <span className="inline-flex w-3 text-muted-foreground" />
          <span>{entry.name}</span>
        </button>
      </li>
    );
  };
  return (
    <ul className="m-0 list-none px-0 py-1">
      {data.entries.map(row)}
      {data.truncated && (
        <li className="text-muted-foreground text-[12px] py-1 px-3">{t("files.truncated")}</li>
      )}
    </ul>
  );
}

function Preview(props: { ui: WorkspaceUi; path: string; version: number; onBack(): void }) {
  const client = useClient();
  const canEdit = useCan("files-write");
  const [problem, setProblem] = useState<string | null>(null);
  const { data, error } = useCall<FilesReadResult>(
    "files.read",
    { threadId: props.ui.threadId, path: props.path },
    `${props.path}:${props.version}`,
  );
  const openInEditor = async () => {
    setProblem(null);
    try {
      await client.call("files.openInEditor", { threadId: props.ui.threadId, path: props.path });
    } catch (e) {
      setProblem(e instanceof ServiceCallError ? `${errorText(e.code)} ${e.message}` : String(e));
    }
  };
  return (
    <div className="file-preview">
      <div className="flex items-center gap-2 py-2 px-2.5 border-b border-border sticky top-0 bg-card z-1">
        <Button
          type="button"
          variant="link"
          size="sm"
          className="inline-flex items-center gap-1.5"
          onClick={props.onBack}
        >
          <ArrowLeft size={13} aria-hidden="true" />
          {t("files.back")}
        </Button>
        <code className="overflow-hidden text-ellipsis whitespace-nowrap text-[12px]">
          {props.path}
        </code>
        <span className="flex-1" />
        {canEdit && (
          <Button type="button" variant="link" size="sm" onClick={() => void openInEditor()}>
            {t("files.openInEditor")}
          </Button>
        )}
      </div>
      {problem && <FieldError className="m-0 py-2 px-3">{problem}</FieldError>}
      {error && <FieldError className="m-0 py-2 px-3">{errorText(error.code)}</FieldError>}
      {data?.kind === "binary" && (
        <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">
          {t("files.binary", { size: formatBytes(data.size) })}
        </p>
      )}
      {data?.kind === "text" && (
        <>
          {data.truncated && (
            <p className="text-muted-foreground text-[12px] py-2 px-3 m-0">
              {t("files.truncatedFile")}
            </p>
          )}
          <pre className="m-0 py-2.5 px-3 [font:12.5px_/_1.5_var(--font-code)] whitespace-pre overflow-auto">
            {data.text}
          </pre>
        </>
      )}
    </div>
  );
}

/** Lazy file tree with name and content search, and a read-only preview (10). */
export function FileBrowser(props: { ui: WorkspaceUi }) {
  const { ui } = props;
  const version = useStore(ui.store, (s) => s.workspaceVersion);
  const [query, setQuery] = useState("");
  const [content, setContent] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const search = useCall<FilesSearchResult>(
    "files.search",
    { threadId: ui.threadId, query: query.trim(), mode: content ? "content" : "name", limit: 100 },
    query.trim().length >= 2 ? `${content}:${query.trim()}:${version}` : null,
  );
  if (file) return <Preview ui={ui} path={file} version={version} onBack={() => setFile(null)} />;
  return (
    <div className="file-browser">
      <div className="flex items-center gap-2 py-2 px-2.5 border-b border-border sticky top-0 bg-card z-1 flex-wrap">
        <Input
          size="sm"
          type="search"
          placeholder={t("files.search")}
          aria-label={t("files.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="text-[12px] text-muted-foreground inline-flex items-center gap-1.5">
          <input type="checkbox" checked={content} onChange={(e) => setContent(e.target.checked)} />
          {t("files.searchContent")}
        </label>
      </div>
      {query.trim().length >= 2 ? (
        <ul className="m-0 list-none px-0 py-1">
          {search.data?.matches.length === 0 && (
            <li className="text-muted-foreground text-[12px] py-2 px-3 m-0">
              {t("files.noMatches")}
            </li>
          )}
          {search.data?.matches.map((m) => (
            <li key={`${m.path}:${m.line ?? 0}:${m.column ?? 0}`}>
              <button
                type="button"
                className="flex items-start gap-0 w-full py-1 px-3 bg-transparent border-0 text-left cursor-pointer hover:bg-accent flex-col"
                onClick={() => setFile(m.path)}
              >
                <span className="flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[12.5px]">
                  {m.path}
                  {m.line ? `:${m.line}` : ""}
                </span>
                {m.text && (
                  <span className="text-muted-foreground text-[12px] font-mono whitespace-nowrap overflow-hidden text-ellipsis max-w-full">
                    {m.text.trim()}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Folder ui={ui} dir="" depth={0} version={version} onOpen={setFile} />
      )}
    </div>
  );
}
