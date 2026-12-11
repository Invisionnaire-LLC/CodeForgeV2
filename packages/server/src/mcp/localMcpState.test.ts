import type { InstanceId, InstanceView } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { createLocalMcpState } from "./localMcpState.ts";
import type { LocalMcpEntry } from "./localServers.ts";

const CLAUDE = "ins_claude" as InstanceId;
const CODEX = "ins_codex" as InstanceId;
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
    expect(state.onFor(CLAUDE)).toEqual({ unityMCP: unity.config });
    setList([cal]);
    // A server removed from its file is not started, though it stays turned on.
    expect(state.onFor(CLAUDE)).toEqual({});
    expect(state.onFor(CODEX)).toEqual({});
  });

  it("shows a reported state on the row until the server is listed no more", () => {
    const { state, submitted, setList } = setup([unity], ["unityMCP"]);
    state.refresh();
    state.report(CLAUDE, [{ name: "unityMCP", status: "failed" }]);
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
});
