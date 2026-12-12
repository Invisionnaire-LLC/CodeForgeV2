import { describe, expect, it } from "vitest";
import { cleanTerminalOutput } from "./terminalOutput.ts";

describe("a run command's output as an agent gets it (decision 308)", () => {
  it("takes out colours, cursor moves and window titles", () => {
    const raw = "\x1b]0;title\x07\x1b[1;32mok\x1b[0m done\r\n\x1b[2K\x1b[1Gnext\r\n";
    expect(cleanTerminalOutput(raw)).toBe("ok done\nnext");
  });

  it("keeps a progress line as it ended, and honours backspaces", () => {
    expect(cleanTerminalOutput("10%\r50%\r100%\r\nab\bc\r\n")).toBe("100%\nac");
  });

  it("trims blank lines at the ends and spaces at line ends", () => {
    expect(cleanTerminalOutput("\r\n\r\n  one  \r\ntwo\r\n\r\n")).toBe("  one\ntwo");
  });

  it("stays quick on escape sequences that never end", () => {
    const started = performance.now();
    cleanTerminalOutput("\x1b]0;".repeat(60_000));
    cleanTerminalOutput(`\x1b]${"x".repeat(250_000)}`);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("keeps the end of long output, from a line's start, and says it left some out", () => {
    const raw = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
    const out = cleanTerminalOutput(raw, 50);
    expect(out.startsWith("[")).toBe(true);
    expect(out).toMatch(/^\[earlier output left out\]\nline \d+\n/);
    expect(out.endsWith("line 99")).toBe(true);
  });
});
