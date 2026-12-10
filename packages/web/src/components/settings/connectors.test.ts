import { describe, expect, it } from "vitest";
import { connectorRows } from "./connectors.ts";

describe("connectorRows (decision 272)", () => {
  it("lists reported connectors and the ones turned off, sorted by label", () => {
    expect(
      connectorRows({
        connectors: [
          { name: "claude.ai Slack", status: "needs-auth" },
          { name: "claude.ai Gmail", status: "connected" },
          { name: "claude.ai Notion", status: "disabled" },
        ],
        connectorsOff: { all: false, names: ["claude.ai Gmail", "claude.ai ClickUp"] },
      }),
    ).toEqual([
      // Off, though the last session did not report it: it can be turned back on.
      { name: "claude.ai ClickUp", label: "ClickUp", state: "off", on: false },
      // The user's switch wins over the reported state.
      { name: "claude.ai Gmail", label: "Gmail", state: "off", on: false },
      // On here, but not connected yet in the session that reported it.
      { name: "claude.ai Notion", label: "Notion", state: "pending", on: true },
      { name: "claude.ai Slack", label: "Slack", state: "needs-auth", on: true },
    ]);
  });

  it("shows every row as off when all are off, keeping each one's own switch", () => {
    expect(
      connectorRows({
        connectors: [{ name: "claude.ai Slack", status: "connected" }],
        connectorsOff: { all: true, names: [] },
      }),
    ).toEqual([{ name: "claude.ai Slack", label: "Slack", state: "off", on: true }]);
  });

  it("keeps a name that does not start with claude.ai as it is", () => {
    expect(
      connectorRows({
        connectors: [{ name: "Team Wiki", status: "failed" }],
        connectorsOff: { all: false, names: [] },
      }),
    ).toEqual([{ name: "Team Wiki", label: "Team Wiki", state: "failed", on: true }]);
  });
});
