import type { InstanceView, ServerMessage, ThreadId } from "@codeforge/contracts";
import {
  NO_THREAD_DEFAULTS,
  REPLAY_INSTANCE_ID,
  type ThreadDefaults,
  WorkspaceError,
  type WorkspacePort,
} from "@codeforge/core";
import { noopLogger } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import { ALL_SCOPES, type DeviceContext, LOCAL_DEVICE_ID } from "./auth/auth.ts";
import { createConnection } from "./net/connection.ts";
import { createHarness } from "./testing/harness.ts";

const catalog: NonNullable<InstanceView["catalog"]> = {
  source: "bundled",
  updatedAt: 1,
  agentModes: [],
  defaultAgentMode: null,
  models: [
    { id: "model-a", label: "A", isDefault: true, efforts: ["low", "high"], defaultEffort: "low" },
    { id: "model-b", label: "B", isDefault: false, efforts: [], defaultEffort: null },
  ],
};

const defaults = (over: Partial<ThreadDefaults>): ThreadDefaults => ({
  ...NO_THREAD_DEFAULTS,
  ...over,
});

/** No git anywhere, as the server's port says it. */
const notGit = (): WorkspacePort => ({
  capture: async () => null,
  changedSince: async () => [],
  planRestore: async () => ({ written: [], deleted: [] }),
  restore: async () => ({ written: [], deleted: [] }),
  createWorktree: async () => {
    throw new WorkspaceError("not_a_git_repo", "The project is not a git repository.");
  },
  removeWorktree: async () => {},
  createFolder: async ({ parent, name }) => `${parent}/${name}`,
  removeFolder: async () => {},
  deleteCheckpointRefs: async () => {},
});

const threadOf = (h: Awaited<ReturnType<typeof createHarness>>, id: ThreadId) => {
  const t = h.store.read.thread(id);
  if (!t) throw new Error("no thread");
  return t;
};

describe("defaults for new threads (decision 246)", () => {
  it("a new thread takes the server's model, effort and mode", async () => {
    const h = await createHarness({
      catalog,
      threadDefaults: defaults({
        model: { instanceId: REPLAY_INSTANCE_ID, model: "model-a", effort: "high" },
        runtimeMode: "full-access",
      }),
    });
    const thread = threadOf(h, await h.thread(await h.project()));
    expect(thread.modelSelection).toEqual({ model: "model-a", effort: "high", agentMode: null });
    expect(thread.runtimeMode).toBe("full-access");
    expect(thread.worktree).toBeNull();
  });

  it("a project's defaults are stored, outlive a restart and win over the server's", async () => {
    const h = await createHarness({
      catalog,
      threadDefaults: defaults({
        model: { instanceId: REPLAY_INSTANCE_ID, model: "model-a", effort: null },
      }),
    });
    const projectId = await h.project();
    const set = h.client({
      type: "project.setThreadDefaults",
      payload: {
        projectId,
        instanceId: REPLAY_INSTANCE_ID,
        threadDefaults: { model: "model-b", effort: null, runtimeMode: "auto-edit", startIn: null },
      },
    });
    expect(set.status).toBe("accepted");
    await h.crashAndRestart();
    expect(h.store.read.project(projectId)?.threadDefaults).toEqual({
      model: "model-b",
      effort: null,
      runtimeMode: "auto-edit",
      startIn: null,
    });
    const thread = threadOf(h, await h.thread(projectId));
    expect(thread.modelSelection.model).toBe("model-b");
    expect(thread.runtimeMode).toBe("auto-edit");

    // Clearing everything stores no defaults at all.
    h.client({
      type: "project.setThreadDefaults",
      payload: {
        projectId,
        instanceId: null,
        threadDefaults: { model: "model-b", effort: null, runtimeMode: null, startIn: null },
      },
    });
    expect(h.store.read.project(projectId)).toMatchObject({
      defaultInstanceId: null,
      threadDefaults: null,
    });
  });

  it("a worktree by default falls back to the project folder when there is no git", async () => {
    const h = await createHarness({
      workspace: notGit(),
      threadDefaults: defaults({ startIn: "worktree" }),
    });
    const projectId = await h.project();
    const id = await h.thread(projectId);
    const created = h.events.find((e) => e.type === "thread.created" && e.threadId === id);
    expect(created?.payload).toMatchObject({
      thread: { worktree: { state: "creating", branch: `codeforge/${id.slice(-8)}` } },
    });
    await h.settle();
    expect(threadOf(h, id).worktree).toBeNull();

    // One asked for on purpose still fails, as before.
    const asked = await h.thread(projectId, { kind: "new-worktree", branchName: "mine" });
    await h.settle();
    expect(threadOf(h, asked).worktree).toMatchObject({ state: "failed" });
  });

  it("a device starts new threads no higher than its ceiling", async () => {
    const h = await createHarness({ threadDefaults: defaults({ runtimeMode: "full-access" }) });
    const projectId = await h.project();
    const sent: ServerMessage[] = [];
    const device: DeviceContext = {
      deviceId: LOCAL_DEVICE_ID,
      label: "Phone",
      kind: "local",
      scopes: ALL_SCOPES,
      modeCeiling: "supervised",
    };
    const connection = createConnection(
      {
        send: (text) => sent.push(JSON.parse(text) as ServerMessage),
        close: () => {},
        bufferedAmount: 0,
      },
      {
        engine: h.engine,
        store: h.store,
        serverInfo: { appVersion: "t", protocolVersion: 1, platform: "test", buildKind: "dev" },
        services: h.services(),
        device,
        auth: { refresh: () => device },
        clock: h.scheduler.clock,
        scheduler: h.scheduler,
        logger: noopLogger,
        platform: "linux",
      },
    );
    connection.receive(
      JSON.stringify({
        type: "hello",
        handshake: {
          protocolVersion: 1,
          minPeerProtocolVersion: 1,
          appVersion: "t",
          capabilityFlags: [],
        },
      }),
    );
    connection.receive(
      JSON.stringify({
        type: "command",
        command: {
          commandId: h.ids.next("command"),
          issuedAt: 0,
          type: "thread.create",
          // A client's own ceiling is replaced by the device's.
          payload: { projectId, modeCeiling: "full-access" },
        },
      }),
    );
    // The command answers after the server's async checks.
    for (let i = 0; i < 20 && !sent.some((m) => m.type === "commandResult"); i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const result = sent.find((m) => m.type === "commandResult") as
      | { result: { status: string; createdIds: string[] } }
      | undefined;
    expect(result?.result.status).toBe("accepted");
    const id = result?.result.createdIds[0] as ThreadId;
    expect(threadOf(h, id).runtimeMode).toBe("supervised");

    // Nor can it make a higher mode a project's default, which threads made elsewhere would take.
    connection.receive(
      JSON.stringify({
        type: "command",
        command: {
          commandId: h.ids.next("command"),
          issuedAt: 0,
          type: "project.setThreadDefaults",
          payload: {
            projectId,
            instanceId: null,
            threadDefaults: {
              model: null,
              effort: null,
              runtimeMode: "full-access",
              startIn: null,
            },
          },
        },
      }),
    );
    for (let i = 0; i < 20 && sent.filter((m) => m.type === "commandResult").length < 2; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    expect(sent.filter((m) => m.type === "commandResult")[1]).toMatchObject({
      result: { status: "rejected", error: { code: "ceiling_exceeded" } },
    });
    expect(h.store.read.project(projectId)?.threadDefaults).toBeNull();

    // Or the server's.
    await expect(
      h.services().call("settings.set", { values: { newThreadRuntimeMode: "auto-edit" } }, device),
    ).rejects.toMatchObject({ code: "ceiling_exceeded" });
    connection.closed();
  });
});
