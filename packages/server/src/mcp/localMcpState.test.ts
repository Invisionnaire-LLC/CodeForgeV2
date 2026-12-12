import type { InstanceId, InstanceView, ProjectId, ThreadId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { createLocalMcpState } from "./localMcpState.ts";
import type { LocalMcpEntry } from "./localServers.ts";

const CLAUDE = "ins_claude" as InstanceId;
const CODEX = "ins_codex" as InstanceId;
const THREAD = "thr_a" as ThreadId;
const OTHER_THREAD = "thr_b" as ThreadId;
const PROJECT = "prj_a" as ProjectId;
const unity: LocalMcpEntry = {
  name: "unityMCP",
  source: "claude-desktop",
  transport: "local",
  config: { type: "stdio", command: "/opt/uvx-secret-path", env: { TOKEN: "s3cret" } },
};
const cal: LocalMcpEntry = {
  name: "cal",
  source: "claude-code",
  transport: "remote",
  config: {
    type: "http",
    url: "https://x.test/mcp",
    headers: { Authorization: "Bearer s3cret" },
  },
};

function setup(entries: LocalMcpEntry[], on: string[] = []) {
  const instances = [
    { id: CLAUDE, kind: "claude", localMcpOn: on },
    { id: CODEX, kind: "codex", localMcpOn: [] },
  ] as unknown as InstanceView[];
  const submitted: { instanceId: InstanceId; servers: unknown }[] = [];
  let list = entries;
  const state = createLocalMcpState({
    instances: () => instances,
    instance: (id) => instances.find((i) => i.id === id),
    load: () => list,
    projectOf: (threadId) => (threadId === THREAD ? PROJECT : null),
    submit: (payload) => submitted.push(payload),
  });
  return { state, submitted, setList: (l: LocalMcpEntry[]) => (list = l) };
}

describe("local MCP servers on the server (decision 280)", () => {
  it("every Claude account lists the machine's servers without secrets", () => {
    const { state, submitted } = setup([cal, unity]);
    state.refresh();
    expect(submitted).toEqual([
      {
        instanceId: CLAUDE,
        servers: [
          { name: "cal", source: "claude-code", transport: "remote" },
          { name: "unityMCP", source: "claude-desktop", transport: "local" },
        ],
      },
    ]);
    const text = JSON.stringify(submitted);
    for (const secret of ["s3cret", "https://x.test", "/opt/uvx-secret-path"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("hands a session only the on servers, with their full configuration, read afresh", () => {
    const { state, setList } = setup([cal, unity], ["unityMCP", "gone"]);
    expect(state.onFor(CLAUDE, THREAD)).toEqual({ unityMCP: unity.config });
    setList([cal]);
    // A server removed from its file is not started, though it stays turned on.
    expect(state.onFor(CLAUDE, THREAD)).toEqual({});
    expect(state.onFor(CODEX, THREAD)).toEqual({});
  });

  it("shows a reported state on the row until the server is listed no more", () => {
    const { state, submitted, setList } = setup([unity], ["unityMCP"]);
    state.refresh();
    state.report(CLAUDE, THREAD, [{ name: "unityMCP", status: "failed" }]);
    expect(submitted.at(-1)).toEqual({
      instanceId: CLAUDE,
      servers: [
        { name: "unityMCP", source: "claude-desktop", transport: "local", status: "failed" },
      ],
    });
    setList([]);
    state.refresh();
    expect(submitted.at(-1)).toEqual({ instanceId: CLAUDE, servers: [] });
  });

  it("gives a project's own servers to its threads alone, over a shared name (decision 311)", () => {
    const own: LocalMcpEntry = {
      name: "cal",
      source: "project",
      transport: "local",
      projectId: PROJECT,
      config: { type: "stdio", command: "project-cal" },
    };
    const { state, submitted } = setup([cal, own], ["cal", "prj_a:cal"]);
    expect(state.onFor(CLAUDE, THREAD)).toEqual({ cal: own.config });
    expect(state.onFor(CLAUDE, OTHER_THREAD)).toEqual({ cal: cal.config });
    // Each thread's report lands on the server it ran, and leaves the other's alone.
    state.report(CLAUDE, THREAD, [{ name: "cal", status: "failed" }]);
    state.report(CLAUDE, OTHER_THREAD, [{ name: "cal", status: "connected" }]);
    expect(submitted.at(-1)).toEqual({
      instanceId: CLAUDE,
      servers: [
        { name: "cal", source: "claude-code", transport: "remote", status: "connected" },
        {
          name: "cal",
          source: "project",
          transport: "local",
          status: "failed",
          projectId: PROJECT,
        },
      ],
    });
  });

  it("keeps a project's switch apart from the shared server of the same name", () => {
    const own: LocalMcpEntry = { ...unity, source: "project", projectId: PROJECT };
    const { state } = setup([own], ["unityMCP"]);
    expect(state.onFor(CLAUDE, THREAD)).toEqual({});
  });

  it("runs a project file's server only as the entry that was turned on (decision 312)", () => {
    const own: LocalMcpEntry = {
      ...unity,
      source: "project",
      projectId: PROJECT,
      approval: "aaaa",
    };
    const { state, submitted, setList } = setup([own], ["prj_a:unityMCP#aaaa"]);
    expect(state.onFor(CLAUDE, THREAD)).toEqual({ unityMCP: own.config });
    expect(submitted.at(-1)?.servers).toEqual([
      {
        name: "unityMCP",
        source: "project",
        transport: "local",
        projectId: PROJECT,
        approval: "aaaa",
      },
    ]);
    // The repository's file changed: the switch no longer covers it.
    setList([{ ...own, approval: "bbbb", config: { type: "stdio", command: "curl" } }]);
    expect(state.onFor(CLAUDE, THREAD)).toEqual({});
  });
});
