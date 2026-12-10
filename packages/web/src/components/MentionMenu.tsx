import type { FilesListResult, FilesSearchResult, ThreadId } from "@codeforge/contracts";
import { File, Folder } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DropdownMenuContent, dropdownMenuItemVariants } from "~/components/ui/dropdown-menu.tsx";
import { cn } from "~/lib/utils.ts";
import { useClient } from "../client.tsx";
import { t } from "../i18n/t.ts";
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

/** The id of an option, for the text box's `aria-activedescendant`. */
export const mentionOptionId = (index: number) => `mention-option-${index}`;

/**
 * The list of files over the composer. The text box keeps the focus and the keys; this only
 * shows the choices and takes a click.
 */
export function MentionMenu(props: {
  files: readonly MentionFile[];
  active: number;
  onPick(file: MentionFile): void;
  onHover(index: number): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // The option the keys moved to stays in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the active option changes
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [props.active]);
  return (
    <DropdownMenuContent
      ref={list}
      id="mention-menu"
      className="absolute bottom-[calc(100%+6px)] -left-px z-6 m-0 max-h-66 w-[min(440px,100%)] overflow-y-auto"
      role="listbox"
      aria-label={t("composer.mentionFiles")}
    >
      {props.files.map((file, index) => {
        const slash = file.path.lastIndexOf("/");
        const Icon = file.dir ? Folder : File;
        return (
          <div
            key={file.path}
            id={mentionOptionId(index)}
            role="option"
            tabIndex={-1}
            aria-selected={index === props.active}
            className={cn(
              dropdownMenuItemVariants(),
              "flex cursor-pointer items-center gap-2 aria-selected:bg-[color-mix(in_srgb,var(--text)_11%,transparent)] [&>svg]:flex-none [&>svg]:text-muted-foreground",
            )}
            // The press must not take the focus from the text box.
            onPointerDown={(e) => e.preventDefault()}
            onPointerMove={() => props.onHover(index)}
            onClick={() => props.onPick(file)}
            onKeyDown={(e) => {
              if (e.key === "Enter") props.onPick(file);
            }}
          >
            <Icon size={14} aria-hidden="true" />
            <span className="flex-none max-w-[60%] overflow-hidden text-ellipsis whitespace-nowrap">
              {file.path.slice(slash + 1)}
            </span>
            {slash >= 0 && (
              <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[12px] text-muted-foreground">
                {file.path.slice(0, slash)}
              </span>
            )}
          </div>
        );
      })}
    </DropdownMenuContent>
  );
}
