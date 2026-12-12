import { describe, expect, it } from "vitest";
import { runnableCommand } from "./shellRun.ts";

describe("a one-line shell block can be run (decision 305)", () => {
  it("runs a one-line block tagged with a shell", () => {
    expect(runnableCommand("bash", "git status --short")).toBe("git status --short");
    expect(runnableCommand("SH", "ls -la\n")).toBe("ls -la");
    expect(runnableCommand("zsh", "  pnpm verify  ")).toBe("pnpm verify");
    expect(runnableCommand("powershell", "Get-ChildItem")).toBe("Get-ChildItem");
  });

  it("leaves out a leading $ prompt", () => {
    expect(runnableCommand("console", "$ npm install")).toBe("npm install");
  });

  it("gives no button to other languages, several lines or an empty block", () => {
    expect(runnableCommand("ts", "console.log(1)")).toBeNull();
    expect(runnableCommand("", "ls")).toBeNull();
    expect(runnableCommand("bash", "cd app\nnpm test")).toBeNull();
    expect(runnableCommand("bash", "   ")).toBeNull();
    expect(runnableCommand("bash", "$ ")).toBeNull();
  });

  it("gives no button to a line with hidden characters, so what is shown is what runs", () => {
    expect(runnableCommand("bash", "echo hi\rrm -rf ~")).toBeNull();
    expect(runnableCommand("bash", "echo \u001b[2Khi")).toBeNull();
    expect(runnableCommand("bash", "ls \u202e txt.sh")).toBeNull();
    expect(runnableCommand("bash", "echo\u200bhi")).toBeNull();
    expect(runnableCommand("bash", "echo\thi")).toBeNull();
    expect(runnableCommand("bash", "ls\u00a0-la")).toBeNull();
    expect(runnableCommand("bash", "ls\u2003-la")).toBeNull();
    expect(runnableCommand("bash", "ls\u3000-la")).toBeNull();
  });

  it("gives no button to a very long line", () => {
    expect(runnableCommand("bash", `echo ${"x".repeat(300)}`)).toBeNull();
  });
});
