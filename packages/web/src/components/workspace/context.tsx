import type { ThreadState } from "@codeforge/client-runtime";
import type { DiffTarget, RunView, ThreadId } from "@codeforge/contracts";
import { createContext, useContext } from "react";
import type { StoreApi } from "zustand/vanilla";

export type PanelTab = "changes" | "files";

/** What the thread page shares with its panels, run footers and notices. */
export interface WorkspaceUi {
  threadId: ThreadId;
  store: StoreApi<ThreadState>;
  panel: PanelTab | null;
  setPanel(tab: PanelTab | null): void;
  diffTarget: DiffTarget;
  showDiff(target: DiffTarget): void;
  terminalOpen: boolean;
  toggleTerminal(): void;
  openRollback(run: RunView): void;
  openHooks(): void;
  /** Adds text to the message box, below what is already there (review comments, 10). */
  appendToDraft(text: string): void;
  /** Bumped after git actions so status views refetch. */
  gitVersion: number;
  bumpGit(): void;
}

export const WorkspaceContext = createContext<WorkspaceUi | null>(null);

export function useWorkspaceUi(): WorkspaceUi | null {
  return useContext(WorkspaceContext);
}
