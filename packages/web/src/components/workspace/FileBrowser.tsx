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
  if (error) return <FieldError className="tree-pad">{errorText(error.code)}</FieldError>;
  if (!data) return null;
  if (data.entries.length === 0 && props.depth === 0) {
    return <p className="muted small panel-pad">{t("files.empty")}</p>;
  }
  const row = (entry: FileEntry) => {
    const pad = { paddingLeft: `${10 + props.depth * 14}px` };
    if (entry.kind === "dir") {
      const expanded = open[entry.path] === true;
      return (
        <li key={entry.path}>
          <button
            type="button"
            className="tree-row"
            style={pad}
            aria-expanded={expanded}
            onClick={() => setOpen({ ...open, [entry.path]: !expanded })}
          >
            <span className="tree-twisty" aria-hidden="true">
              {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </span>
            <span className={entry.ignored ? "muted" : ""}>{entry.name}</span>
            {entry.ignored && !expanded && (
              <span className="muted small"> · {t("files.ignored")}</span>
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
          className="tree-row"
          style={pad}
          onClick={() => props.onOpen(entry.path)}
        >
          <span className="tree-twisty" />
          <span>{entry.name}</span>
        </button>
      </li>
    );
  };
  return (
    <ul className="tree">
      {data.entries.map(row)}
      {data.truncated && <li className="muted small tree-pad">{t("files.truncated")}</li>}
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
      <div className="panel-subhead">
        <Button
          type="button"
          variant="link"
          size="sm"
          className="icon-label"
          onClick={props.onBack}
        >
          <ArrowLeft size={13} aria-hidden="true" />
          {t("files.back")}
        </Button>
        <code className="diff-file-path">{props.path}</code>
        <span className="thread-header-spacer" />
        {canEdit && (
          <Button type="button" variant="link" size="sm" onClick={() => void openInEditor()}>
            {t("files.openInEditor")}
          </Button>
        )}
      </div>
      {problem && <FieldError className="panel-pad m-0">{problem}</FieldError>}
      {error && <FieldError className="panel-pad m-0">{errorText(error.code)}</FieldError>}
      {data?.kind === "binary" && (
        <p className="muted small panel-pad">
          {t("files.binary", { size: formatBytes(data.size) })}
        </p>
      )}
      {data?.kind === "text" && (
        <>
          {data.truncated && <p className="muted small panel-pad">{t("files.truncatedFile")}</p>}
          <pre className="file-text">{data.text}</pre>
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
      <div className="panel-subhead panel-search">
        <Input
          size="sm"
          type="search"
          placeholder={t("files.search")}
          aria-label={t("files.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <label className="small muted checkbox-label">
          <input type="checkbox" checked={content} onChange={(e) => setContent(e.target.checked)} />
          {t("files.searchContent")}
        </label>
      </div>
      {query.trim().length >= 2 ? (
        <ul className="tree">
          {search.data?.matches.length === 0 && (
            <li className="muted small panel-pad">{t("files.noMatches")}</li>
          )}
          {search.data?.matches.map((m) => (
            <li key={`${m.path}:${m.line ?? 0}:${m.column ?? 0}`}>
              <button type="button" className="tree-row tree-match" onClick={() => setFile(m.path)}>
                <span className="diff-file-name">
                  {m.path}
                  {m.line ? `:${m.line}` : ""}
                </span>
                {m.text && <span className="muted small match-text">{m.text.trim()}</span>}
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
