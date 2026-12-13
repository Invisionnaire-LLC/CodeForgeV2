import type { Board } from "@codeforge/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { useClient, useShell } from "../client.tsx";
import { errorText } from "../i18n/t.ts";
import { setCustomModules } from "./customModules.ts";
import { boardOf } from "./grid.ts";

/**
 * The board every thread shows (decision 190), with changes shown at once and saved to the server
 * (decision 182). The page
 * keeps showing a change until the server's board catches up with it; a refused save brings the
 * server's board back. Two devices editing at once: the last save wins on both.
 */
export function useBoard(): {
  board: Board;
  change(next: Board | null): void;
  failed: string | null;
} {
  const client = useClient();
  const saved = useShell((s) => s.board);
  // Before the board is worked out: it may hold modules made in CodeForge (decision 319).
  setCustomModules(useShell((s) => s.modules));
  const [pending, setPending] = useState<Board | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const latest = useRef(0);
  const accepted = useRef(false);

  // The server's board caught up (ours, or a later one from another device after ours was taken).
  useEffect(() => {
    setPending((shown) =>
      shown && (accepted.current || JSON.stringify(shown) === JSON.stringify(saved)) ? null : shown,
    );
  }, [saved]);

  const change = useCallback(
    (next: Board | null) => {
      if (!next) return;
      const attempt = ++latest.current;
      accepted.current = false;
      setPending(next);
      setFailed(null);
      void client.command("board.set", { board: next }).then((result) => {
        if (attempt !== latest.current) return;
        if (result.status === "rejected") {
          setPending(null);
          setFailed(errorText(result.error.code));
          return;
        }
        accepted.current = true;
      });
    },
    [client],
  );

  // An accepted save that changed nothing produces no event: stop waiting for one.
  useEffect(() => {
    if (pending && JSON.stringify(pending) === JSON.stringify(saved)) setPending(null);
  }, [pending, saved]);

  return { board: pending ?? boardOf(saved), change, failed };
}
