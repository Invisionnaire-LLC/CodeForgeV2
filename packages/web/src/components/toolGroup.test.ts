import type { ThreadState } from "@codeforge/client-runtime";
import type { ItemView } from "@codeforge/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { createStore } from "zustand/vanilla";

// The client module looks for the desktop shell's bridge on `window` as it loads.
vi.stubGlobal("window", globalThis);
const { WorkSteps } = await import("./Items.tsx");

const item = (id: string, kind: string, payload: object, status = "done") =>
  ({ id, kind, status, payload }) as unknown as ItemView;

const edit = item("1", "file-change", { changes: [{ path: "/repo/src/Portal.cs" }] });
const refresh = item("2", "tool-call", { name: "unityMCP: refresh_unity" });
const failing = item("3", "command", { command: "ls nowhere", exitCode: 1 });

function text(items: ItemView[], live: boolean): string {
  const store = createStore(() => ({ items: {} }) as unknown as ThreadState);
  const steps = [{ type: "tools" as const, items }];
  return renderToStaticMarkup(createElement(WorkSteps, { store, steps, live }))
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ");
}

describe("the line tool calls share (decision 347)", () => {
  it("names the current call while the agent works, and not the ones before it", () => {
    const shown = text([edit, refresh], true);
    expect(shown).toContain("unityMCP: refresh_unity");
    expect(shown).toContain("2 tool calls");
    expect(shown).not.toContain("Portal.cs");
    expect(text([refresh, edit], true)).toContain("Edited Portal.cs");
  });

  it("counts the calls afterwards, and the ones that failed", () => {
    const shown = text([edit, refresh, failing], false);
    expect(shown).toContain("3 tool calls · 1 failed");
    expect(shown).not.toContain("refresh_unity");
    expect(text([failing, failing], false)).toContain("Ran 2 commands");
  });
});
