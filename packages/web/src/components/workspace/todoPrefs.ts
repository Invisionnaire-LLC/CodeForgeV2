import { create } from "zustand";

const KEY = "codeforge.todo";

interface Saved {
  /** The list each project shows, by its path in the folder (decision 366). */
  files: Record<string, string>;
  hideDone: boolean;
}

function load(): Saved {
  const none: Saved = { files: {}, hideDone: false };
  if (typeof localStorage === "undefined") return none;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Saved> | null;
    const files: Record<string, string> = {};
    for (const [project, file] of Object.entries(saved?.files ?? {})) {
      if (typeof file === "string") files[project] = file;
    }
    return { files, hideDone: saved?.hideDone === true };
  } catch {
    return none;
  }
}

interface TodoPrefs extends Saved {
  /** Shows `file` in the project's To-do module; null goes back to its `TODO.md`. */
  choose(projectId: string, file: string | null): void;
  toggleDone(): void;
}

/** What this device's To-do module shows: which list, and whether done items are hidden. */
export const useTodoPrefs = create<TodoPrefs>((set, get) => {
  const put = (next: Saved) => {
    localStorage.setItem(KEY, JSON.stringify(next));
    set(next);
  };
  return {
    ...load(),
    choose(projectId, file) {
      const { [projectId]: _, ...rest } = get().files;
      put({
        files: file === null ? rest : { ...rest, [projectId]: file },
        hideDone: get().hideDone,
      });
    },
    toggleDone: () => put({ files: get().files, hideDone: !get().hideDone }),
  };
});
