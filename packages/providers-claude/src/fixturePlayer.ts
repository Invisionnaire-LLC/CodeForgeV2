import type {
  AdapterEvent,
  Capabilities,
  ProviderAdapter,
  ProviderSession,
  TurnRef,
} from "@codeforge/core";
import type { FixtureEntry } from "./adapter.ts";
import { createTranslator } from "./translate.ts";

const capabilities: Capabilities = {
  resume: true,
  steer: false,
  rollback: "none",
  runtimeModes: ["supervised", "auto-edit", "full-access"],
};

/** Parses a recorded fixture (one JSON entry per line). */
export function parseFixture(text: string): FixtureEntry[] {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as FixtureEntry);
}

/**
 * Replays recorded provider traffic through the real translator. It pauses exactly where the live
 * session waited for a person (a permission prompt, a Stop, the next message) and continues when
 * the test does the same, so a recording exercises the adapter and the whole core.
 */
export function createFixtureAdapter(entries: readonly FixtureEntry[]): ProviderAdapter {
  return {
    kind: "claude",
    capabilities,
    async openSession({ sessionId }): Promise<ProviderSession> {
      const translator = createTranslator({ cwd: "/workspace" });
      const listeners = new Set<(event: AdapterEvent) => void>();
      const exitListeners = new Set<(reason: string) => void>();
      let index = 0;
      let pendingPermission: string | null = null;

      const emit = (events: AdapterEvent[]) => {
        for (const event of events) for (const listener of listeners) listener(event);
      };

      const pump = () => {
        while (index < entries.length) {
          const entry = entries[index];
          if (!entry) return;
          switch (entry.t) {
            case "msg":
              index += 1;
              emit(translator.message(entry.m));
              break;
            case "perm": {
              index += 1;
              const { nativeRef, events } = translator.permission(entry.r);
              pendingPermission = nativeRef;
              emit(events);
              return;
            }
            case "answer":
              index += 1;
              break;
            case "interrupt":
            case "turn":
              return;
            case "exit":
              index += 1;
              emit(translator.exit(entry.reason));
              for (const listener of exitListeners) listener(entry.reason);
              return;
          }
        }
      };

      return {
        sessionId,
        async startTurn(turn) {
          const entry = entries[index];
          if (entry?.t !== "turn") throw new Error(`fixture expected a turn at entry ${index}`);
          index += 1;
          translator.beginTurn({ runId: turn.runId, attempt: turn.attempt } satisfies TurnRef);
          pump();
        },
        async respond(nativeRef) {
          if (pendingPermission !== nativeRef) return;
          pendingPermission = null;
          pump();
        },
        async interrupt() {
          if (entries[index]?.t !== "interrupt") return;
          index += 1;
          translator.markInterrupted();
          pump();
        },
        async steer() {},
        async kill() {
          for (const listener of exitListeners) listener("killed");
        },
        async close() {
          listeners.clear();
        },
        onEvent(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        onExit(listener) {
          exitListeners.add(listener);
          return () => exitListeners.delete(listener);
        },
      };
    },
  };
}
