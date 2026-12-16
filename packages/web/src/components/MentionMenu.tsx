import type { FilesListResult, FilesSearchResult, ThreadId } from "@codeforge/contracts";
import { File, Folder } from "lucide-react";
import { useEffect, useState } from "react";
import { useClient } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { CompletionMenu } from "./CompletionMenu.tsx";
import type { MentionFile } from "./mention.ts";

/**
 * The files a mention's word offers (decision 210): the top of the thread's folder while nothing
 * is typed after the `@`, then the files whose path holds the word, as the Files module's own
 * search ranks them. The last list stays up while the next one loads, so the menu does not blink.
 * `query` is null while no mention is open.
 */
export function useMentionFiles(threadId: ThreadId, query: string | null): MentionFile[] {
  const client = useClient();
  const [files, setFiles] = useState<MentionFile[]>([]);
  useEffect(() => {
    if (query === null) {
      setFiles([]);
      return;
    }
    let current = true;
    const load = async (): Promise<MentionFile[]> => {
      if (query === "") {
        const top = (await client.call("files.list", { threadId, dir: "" })) as FilesListResult;
        return top.entries
          .filter((e) => !e.ignored && e.kind !== "symlink")
          .slice(0, 50)
          .map((e) => ({ path: e.path, dir: e.kind === "dir" }));
      }
      const found = (await client.call("files.search", {
        threadId,
        query,
        mode: "name",
        limit: 30,
      })) as FilesSearchResult;
      return found.matches.map((m) => ({ path: m.path, dir: false }));
    };
    // A short wait while typing, so each letter is not its own search.
    const timer = setTimeout(
      () =>
        void load().then(
          (found) => current && setFiles(found),
          () => current && setFiles([]),
        ),
      query === "" ? 0 : 90,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [client, threadId, query]);
  return files;
}

/** The list of files over the composer. */
export function MentionMenu(props: {
  files: readonly MentionFile[];
  active: number;
  onPick(index: number): void;
  onHover(index: number): void;
}) {
  return (
    <CompletionMenu
      label={t("composer.mentionFiles")}
      active={props.active}
      onPick={props.onPick}
      onHover={props.onHover}
      options={props.files.map((file) => {
        const slash = file.path.lastIndexOf("/");
        const Icon = file.dir ? Folder : File;
        return {
          key: file.path,
          icon: <Icon size={14} aria-hidden="true" />,
          name: file.path.slice(slash + 1),
          detail: file.path.slice(0, Math.max(0, slash)),
        };
      })}
    />
  );
}
