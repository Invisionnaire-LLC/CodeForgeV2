import { describe, expect, it } from "vitest";
import { localMcpRows } from "./localMcp.ts";

const unity = { name: "unityMCP", source: "claude-desktop", transport: "local" } as const;
const cal = { name: "cal", source: "claude-code", transport: "remote" } as const;

describe("localMcpRows (decision 280)", () => {
  it("lists the servers by name, off until turned on", () => {
    expect(localMcpRows({ localMcp: [unity, cal], localMcpOn: [] })).toEqual([
      { name: "cal", source: "claude-code", transport: "remote", on: false, state: "off" },
      { name: "unityMCP", source: "claude-desktop", transport: "local", on: false, state: "off" },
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
});
