import { describe, expect, it } from "vitest";
import { accountLetters, markShown, textOn } from "./accountMark.ts";

describe("accountLetters", () => {
  it("takes the account's own name, the provider's left out", () => {
    expect(accountLetters("Claude Code Personal", "Claude Code")).toBe("PE");
    expect(accountLetters("Claude Code Work", "Claude Code")).toBe("WO");
    expect(accountLetters("Codex (side project)", "Codex")).toBe("SP");
    expect(accountLetters("Work", "Claude Code")).toBe("WO");
  });

  it("uses the whole name when it has nothing of its own", () => {
    expect(accountLetters("Claude Code", "Claude Code")).toBe("CC");
    expect(accountLetters("Codex", "Codex")).toBe("CO");
  });

  it("keeps letters whole and upper-cases them", () => {
    expect(accountLetters("Claude Code école", "Claude Code")).toBe("ÉC");
    expect(accountLetters("Codex 2", "Codex")).toBe("2");
  });
});

describe("markShown", () => {
  const account = { id: "a", kind: "claude", enabled: true, accentColor: null, mark: null };
  it("shows on a logo shared with another turned-on account, or with a colour or mark of its own", () => {
    expect(markShown(account, [account])).toBe(false);
    expect(markShown(account, [account, { ...account, id: "b" }])).toBe(true);
    expect(markShown(account, [account, { ...account, id: "b", enabled: false }])).toBe(false);
    expect(markShown(account, [account, { ...account, id: "b", kind: "codex" }])).toBe(false);
    expect(markShown({ ...account, accentColor: "#ff0000" }, [account])).toBe(true);
    expect(markShown({ ...account, mark: { kind: "emoji", text: "💼" } }, [account])).toBe(true);
  });
});

describe("textOn", () => {
  it("picks black or white, whichever reads better on the colour", () => {
    expect(textOn("#ffffff")).toBe("#000000");
    expect(textOn("#ffd400")).toBe("#000000");
    expect(textOn("#1d4ed8")).toBe("#ffffff");
    expect(textOn("#000000")).toBe("#ffffff");
  });
});
