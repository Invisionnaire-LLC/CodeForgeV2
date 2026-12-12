import type { ProjectId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { localMcpRows } from "./localMcp.ts";

const unity = { name: "unityMCP", source: "claude-desktop", transport: "local" } as const;
const cal = { name: "cal", source: "claude-code", transport: "remote" } as const;

describe("localMcpRows (decision 280)", () => {
  it("lists the servers by name, off until turned on", () => {
    expect(localMcpRows({ localMcp: [unity, cal], localMcpOn: [] })).toEqual([
      {
        name: "cal",
        label: "cal",
        source: "claude-code",
        transport: "remote",
        on: false,
        state: "off",
      },
      {
        name: "unityMCP",
        label: "unityMCP",
        source: "claude-desktop",
        transport: "local",
        on: false,
        state: "off",
      },
    ]);
  });

  it("shows an on server without a state, or disabled, as connecting", () => {
    expect(
      localMcpRows({
        localMcp: [unity, { ...cal, status: "disabled" }],
        localMcpOn: ["unityMCP", "cal"],
      }).map((r) => r.state),
    ).toEqual(["pending", "pending"]);
  });

  it("shows an on server's reported state, and an off one as off whatever it reported", () => {
    expect(
      localMcpRows({
        localMcp: [
          { ...unity, status: "failed" },
          { ...cal, status: "connected" },
        ],
        localMcpOn: ["unityMCP"],
      }).map((r) => [r.name, r.state]),
    ).toEqual([
      ["cal", "off"],
      ["unityMCP", "failed"],
    ]);
  });

  it("names a plugin's server without its prefix and keeps a project's switch apart (decision 311)", () => {
    const projectId = "prj_1" as ProjectId;
    const rows = localMcpRows({
      localMcp: [
        { name: "plugin:deploy-on-aws:awsiac", source: "plugin", transport: "local" },
        { name: "db", source: "project", transport: "local", projectId, approval: "aaaa" },
        { name: "db", source: "claude-code", transport: "remote" },
      ],
      // An earlier version of the file's entry was turned on too: it turns nothing on now.
      localMcpOn: ["prj_1:db#aaaa", "prj_1:db#0000"],
    });
    expect(rows.map((r) => [r.label, r.plugin, r.projectId, r.on])).toEqual([
      ["awsiac", "deploy-on-aws", undefined, false],
      ["db", undefined, undefined, false],
      ["db", undefined, projectId, true],
    ]);
  });
});
