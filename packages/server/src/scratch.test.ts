import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ProjectId, ScheduleId } from "@codeforge/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkThreadPromote } from "./preflight.ts";
import { ensureScratchProject, scratchRoot } from "./scratch.ts";
import { createHarness } from "./testing/harness.ts";
import { createWorkspacePort } from "./workspace/port.ts";

let dataDir: string;
beforeEach(async () => {
  dataDir = await realpath(await mkdtemp(path.join(tmpdir(), "cf-scratch-")));
});
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

type Harness = Awaited<ReturnType<typeof createHarness>>;

const ensure = (h: Harness) =>
  ensureScratchProject({
    dataDir,
    read: h.store.read,
    engine: h.engine,
    ids: h.ids,
    platform: process.platform,
  });

const scratchIds = (h: Harness) =>
  h.sqlite
    .prepare("SELECT id FROM projects WHERE scratch = 1 AND removed_at IS NULL")
    .all()
    .map((row) => row.id as ProjectId);

async function scratchProject(h: Harness): Promise<ProjectId> {
  await ensure(h);
  const [id] = scratchIds(h);
  if (!id) throw new Error("no scratch project");
  return id;
}

describe("threads without a project (decision 313)", () => {
  it("the server makes one No project project, in its data folder, and only once", async () => {
    const h = await createHarness();
    expect(await ensure(h)).toBe(true);
    expect(await ensure(h)).toBe(false);
    const ids = scratchIds(h);
    expect(ids).toHaveLength(1);
    expect(h.store.read.project(ids[0] as ProjectId)).toMatchObject({
      scratch: true,
      rootPath: scratchRoot(dataDir),
    });
    expect(existsSync(scratchRoot(dataDir))).toBe(true);
    // It is still there, and still the only one, after a restart.
    await h.crashAndRestart();
    expect(await ensure(h)).toBe(false);
    expect(scratchIds(h)).toHaveLength(1);
  });

  it("a client cannot make a scratch project, or remove or move the server's", async () => {
    const h = await createHarness();
    const own = await h.project();
    expect(h.store.read.project(own)?.scratch).toBe(false);
    const projectId = await scratchProject(h);
    const renamed = h.client({ type: "project.rename", payload: { projectId, name: "Mine" } });
    expect(renamed).toMatchObject({ status: "rejected", error: { code: "validation_failed" } });
    const removed = h.client({ type: "project.remove", payload: { projectId } });
    expect(removed.status).toBe("rejected");
    const moved = h.submit({
      type: "project.relocate",
      payload: { projectId, rootPath: "/elsewhere", rootKey: "/elsewhere", pathCheck: "ok" },
    });
    expect(moved.status).toBe("rejected");
    expect(h.store.read.project(projectId)?.removedAt).toBeNull();
  });

  it("each thread gets a folder of its own, whatever binding was asked for", async () => {
    const h = await createHarness({ workspace: createWorkspacePort() });
    const projectId = await scratchProject(h);
    const first = await h.thread(projectId);
    const second = await h.thread(projectId, { kind: "new-worktree", branchName: "feature" });
    await h.settle();
    const folders = [first, second].map((id) => h.store.read.thread(id)?.worktree);
    for (const folder of folders) {
      expect(folder).toMatchObject({ branch: "", state: "ready" });
      expect(path.dirname(folder?.path ?? "")).toBe(scratchRoot(dataDir));
      expect(existsSync(folder?.path ?? "")).toBe(true);
    }
    expect(folders[0]?.path).not.toBe(folders[1]?.path);
  });

  it("deleting the thread deletes its folder only when asked", async () => {
    const h = await createHarness({ workspace: createWorkspacePort() });
    const projectId = await scratchProject(h);
    const kept = await h.thread(projectId);
    const gone = await h.thread(projectId);
    await h.settle();
    const folderOf = (id: typeof kept) => h.store.read.thread(id)?.worktree?.path ?? "";
    const keptFolder = folderOf(kept);
    const goneFolder = folderOf(gone);
    await writeFile(path.join(goneFolder, "notes.txt"), "x");
    h.client({ type: "thread.delete", payload: { threadId: kept, removeWorktree: false } });
    h.client({ type: "thread.delete", payload: { threadId: gone, removeWorktree: true } });
    await h.settle();
    expect(existsSync(keptFolder)).toBe(true);
    expect(existsSync(goneFolder)).toBe(false);
    expect(existsSync(scratchRoot(dataDir))).toBe(true);
  });
});

describe("a thread without a project becomes a project (decision 314)", () => {
  it("makes a project at the thread's folder and moves the thread and its schedules there", async () => {
    const h = await createHarness({ workspace: createWorkspacePort() });
    const scratchId = await scratchProject(h);
    const threadId = await h.thread(scratchId);
    const other = await h.thread(scratchId);
    await h.settle();
    const folder = h.store.read.thread(threadId)?.worktree?.path ?? "";
    const recurrence = { kind: "interval" as const, everyMinutes: 60 };
    const schedule = (target: typeof threadId) => {
      const result = h.client({
        type: "schedule.create",
        payload: {
          projectId: scratchId,
          label: "Nightly",
          prompt: "check",
          timeZone: "UTC",
          threadId: target,
          instanceId: null,
          recurrence,
        },
      });
      if (result.status !== "accepted") throw new Error(result.error.code);
      return result.createdIds[0] as ScheduleId;
    };
    const moved = schedule(threadId);
    const stays = schedule(other);

    const result = h.client({ type: "thread.promote", payload: { threadId, name: "Sketch" } });
    if (result.status !== "accepted") throw new Error(result.error.code);
    const projectId = result.createdIds[0] as ProjectId;
    expect(h.store.read.project(projectId)).toMatchObject({
      name: "Sketch",
      rootPath: folder,
      scratch: false,
    });
    expect(h.store.read.thread(threadId)).toMatchObject({ projectId, worktree: null });
    expect(h.engine.read.schedule(moved)?.projectId).toBe(projectId);
    expect(h.engine.read.schedule(stays)?.projectId).toBe(scratchId);
    expect(h.store.read.thread(other)?.projectId).toBe(scratchId);

    // It is an ordinary thread of an ordinary project now: no second time, and deleting it
    // leaves the project's folder alone.
    expect(h.client({ type: "thread.promote", payload: { threadId } }).status).toBe("rejected");
    for (const scheduleId of [moved, stays]) {
      h.client({ type: "schedule.delete", payload: { scheduleId } });
    }
    h.client({ type: "thread.delete", payload: { threadId, removeWorktree: true } });
    await h.settle();
    expect(existsSync(folder)).toBe(true);
  });

  it("refuses a thread of an ordinary project, and one that is working", async () => {
    const h = await createHarness({ workspace: createWorkspacePort() });
    const ordinary = await h.thread(await h.project());
    const refused = h.client({ type: "thread.promote", payload: { threadId: ordinary } });
    expect(refused).toMatchObject({ status: "rejected", error: { code: "validation_failed" } });

    const threadId = await h.thread(await scratchProject(h));
    await h.settle();
    h.send(threadId, "hello");
    const busy = h.client({ type: "thread.promote", payload: { threadId } });
    expect(busy).toMatchObject({ status: "rejected", error: { code: "thread_busy" } });
  });

  it("the server checks the folder on disk, and a missing one is refused", async () => {
    const h = await createHarness({ workspace: createWorkspacePort() });
    const threadId = await h.thread(await scratchProject(h));
    await h.settle();
    const folder = h.store.read.thread(threadId)?.worktree?.path ?? "";
    const checked = await checkThreadPromote({ threadId }, h.store.read, process.platform);
    expect(checked.payload).toMatchObject({
      rootPath: folder,
      pathCheck: "ok",
      name: h.store.read.thread(threadId)?.title,
    });
    await rm(folder, { recursive: true });
    const gone = await checkThreadPromote({ threadId }, h.store.read, process.platform);
    expect(gone.payload.pathCheck).toBe("missing");
    expect(h.submit(gone)).toMatchObject({ status: "rejected", error: { code: "path_not_found" } });
  });
});

describe("a thread without a project moves to a project (decision 315)", () => {
  it("moves the thread, keeps its old folder, and starts a new conversation there", async () => {
    const h = await createHarness({ workspace: createWorkspacePort() });
    const scratchId = await scratchProject(h);
    const projectId = await h.project();
    const threadId = await h.thread(scratchId);
    await h.settle();
    const folder = h.store.read.thread(threadId)?.worktree?.path ?? "";
    h.send(threadId, "first");
    await h.settle();

    const moved = h.client({ type: "thread.move", payload: { threadId, projectId } });
    expect(moved.status).toBe("accepted");
    expect(h.store.read.thread(threadId)).toMatchObject({
      projectId,
      worktree: null,
      handoffPending: true,
    });
    await h.settle();
    // The session left in the old folder is gone; the folder and its files are not.
    const thread = h.store.read.thread(threadId);
    expect(h.sessions.get(thread?.instanceId as never, threadId)).toBeNull();
    expect(existsSync(folder)).toBe(true);

    // The next message goes out as a handoff, and the flag clears.
    h.send(threadId, "second");
    await h.settle();
    expect(h.store.read.thread(threadId)?.handoffPending).toBe(false);
    // It is an ordinary thread now: it cannot move again.
    const again = h.client({ type: "thread.move", payload: { threadId, projectId } });
    expect(again.status).toBe("rejected");
  });

  it("deletes the old folder when asked", async () => {
    const h = await createHarness({ workspace: createWorkspacePort() });
    const scratchId = await scratchProject(h);
    const projectId = await h.project();
    const threadId = await h.thread(scratchId);
    await h.settle();
    const folder = h.store.read.thread(threadId)?.worktree?.path ?? "";
    await writeFile(path.join(folder, "notes.txt"), "x");
    h.client({ type: "thread.move", payload: { threadId, projectId, removeFolder: true } });
    await h.settle();
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(scratchRoot(dataDir))).toBe(true);
    expect(h.store.read.thread(threadId)?.projectId).toBe(projectId);
  });

  it("refuses an ordinary thread, No project as the target, and a working thread", async () => {
    const h = await createHarness({ workspace: createWorkspacePort() });
    const scratchId = await scratchProject(h);
    const projectId = await h.project();
    const ordinary = await h.thread(projectId);
    const threadId = await h.thread(scratchId);
    await h.settle();
    const move = (payload: { threadId: typeof threadId; projectId: ProjectId }) =>
      h.client({ type: "thread.move", payload });
    expect(move({ threadId: ordinary, projectId })).toMatchObject({
      status: "rejected",
      error: { code: "validation_failed" },
    });
    expect(move({ threadId, projectId: scratchId })).toMatchObject({
      status: "rejected",
      error: { code: "validation_failed" },
    });
    expect(
      move({ threadId, projectId: "prj_00000000-0000-7000-8000-000000000000" as ProjectId }),
    ).toMatchObject({
      status: "rejected",
      error: { code: "not_found" },
    });
    h.send(threadId, "hello");
    expect(move({ threadId, projectId })).toMatchObject({
      status: "rejected",
      error: { code: "thread_busy" },
    });
  });
});

describe("plain folders in the workspace port", () => {
  it("a taken name gets a suffix, and only a folder inside the parent is removed", async () => {
    const port = createWorkspacePort();
    const parent = path.join(dataDir, "scratch");
    const a = await port.createFolder({ parent, name: "2026-12-12-abc" });
    const b = await port.createFolder({ parent, name: "2026-12-12-abc" });
    expect(a).toBe(path.join(parent, "2026-12-12-abc"));
    expect(b).toBe(path.join(parent, "2026-12-12-abc-2"));
    await expect(port.removeFolder({ parent, path: parent })).rejects.toThrow();
    await expect(port.removeFolder({ parent, path: dataDir })).rejects.toThrow();
    await expect(
      port.removeFolder({ parent, path: path.join(a, "..", "..", "scratch") }),
    ).rejects.toThrow();
    expect(existsSync(a)).toBe(true);
    await port.removeFolder({ parent, path: a });
    expect(existsSync(a)).toBe(false);
    expect(existsSync(b)).toBe(true);
  });
});
