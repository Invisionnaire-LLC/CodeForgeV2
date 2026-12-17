import type { RunId, ThreadId } from "@codeforge/contracts";
import { createIdGenerator, createManualScheduler, noopLogger } from "@codeforge/shared";
import { expect, it } from "vitest";
import { createBatchCommitter } from "./batchCommitter.ts";
import type { Engine } from "./engine.ts";

it("passes activity on at once and never commits it (decision 362)", () => {
  const scheduler = createManualScheduler();
  const active: RunId[] = [];
  const submitted: unknown[] = [];
  const engine = {
    publishActivity: (runId: RunId) => active.push(runId),
    submit: (_id: unknown, command: unknown) => {
      submitted.push(command);
      return { status: "accepted" };
    },
  } as unknown as Engine;
  const committer = createBatchCommitter({
    engine,
    scheduler,
    ids: createIdGenerator(scheduler.clock),
    logger: noopLogger,
    windowMs: 50,
  });
  const runId = "run_1" as RunId;
  committer.accept("thr_1" as ThreadId, { type: "activity", runId, attempt: 1 });
  expect(active).toEqual([runId]);
  scheduler.advance(1_000);
  committer.flushAll();
  expect(submitted).toEqual([]);
});
