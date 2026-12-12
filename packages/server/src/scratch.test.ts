import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ProjectId } from "@codeforge/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
