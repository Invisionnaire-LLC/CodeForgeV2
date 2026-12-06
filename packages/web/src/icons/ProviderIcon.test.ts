import { ACP_AGENTS, ACP_CUSTOM, acpKind } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { logoOf } from "./ProviderIcon.tsx";

describe("provider logos (decision 183)", () => {
  it("names the first-party providers by their logo", () => {
    expect(logoOf("claude")).toBe("claude");
    expect(logoOf("codex")).toBe("codex");
  });

  it("has a logo for every registry agent except Auggie, which has none to use", () => {
    const missing = ACP_AGENTS.filter((a) => logoOf(acpKind(a.id)) === null).map((a) => a.id);
    expect(missing).toEqual(["auggie"]);
  });

  it("falls back to the generic agent icon for custom agents and replay", () => {
    expect(logoOf(acpKind(ACP_CUSTOM))).toBeNull();
    expect(logoOf("replay")).toBeNull();
  });
});
