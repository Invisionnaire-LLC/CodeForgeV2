import type { ThreadState } from "@codeforge/client-runtime";
import type { DiffTarget, RunView, TerminalId, ThreadId } from "@codeforge/contracts";
import { createContext, useContext } from "react";
import type { StoreApi } from "zustand/vanilla";

/** The modules other parts of the page can bring forward (decision 182). */
export type RevealKind = "changes" | "files" | "preview" | "terminal";

/** What the thread page shares with its modules, run footers and notices. */
export interface WorkspaceUi {
  threadId: ThreadId;
  store: StoreApi<ThreadState>;
  /**
   * Brings a module forward: its tab on the board, or a temporary drawer when the board does not
   * have it.
   */
  reveal(kind: RevealKind): void;
  diffTarget: DiffTarget;
  showDiff(target: DiffTarget): void;
  /**
   * Brings the terminal module forward with the keyboard in it: on this terminal (a project
   * action's output, 07), or on its current one.
   */
  showTerminal(terminalId?: TerminalId): void;
  /** The terminal to bring forward (null: the current one), and a counter that changes each time. */
  terminalFocus: { id: TerminalId | null; version: number } | null;
  /** Brings the preview forward, on this page when one is given (it becomes the thread's). */
  showPreview(url?: string): void;
  /**
   * The rollback dialog for a run. With `edit` (the run's message), it rewinds to before the run
   * and puts the message back in the message box (decision 378).
   */
  openRollback(run: RunView, edit?: string): void;
  openHooks(): void;
  /** Adds text to the message box, below what is already there (review comments, 10). */
  appendToDraft(text: string): void;
  /** Replaces what is in the message box. */
  replaceDraft(text: string): void;
  /** Bumped after git actions so status views refetch. */
  gitVersion: number;
  bumpGit(): void;
}

export const WorkspaceContext = createContext<WorkspaceUi | null>(null);

export function useWorkspaceUi(): WorkspaceUi | null {
  return useContext(WorkspaceContext);
}
