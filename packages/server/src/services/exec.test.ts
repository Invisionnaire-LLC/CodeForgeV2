import { describe, expect, it } from "vitest";
import { EXEC_OUTPUT_LIMIT, execCommand } from "./exec.ts";

const node = (script: string) => ({ file: process.execPath, args: ["-e", script] });
const run = (script: string, timeoutMs = 10_000) => {
  const recorded: number[] = [];
  const forgotten: number[] = [];
  const result = execCommand({
    shell: node(script),
    cwd: process.cwd(),
    env: process.env,
    timeoutMs,
    record: (pid) => {
      recorded.push(pid);
      return () => forgotten.push(pid);
    },
  });
  return { result, recorded, forgotten };
};

describe("a module's command (decision 323)", () => {
  it("keeps stdout and stderr apart with the exit code, and forgets the process after", async () => {
    const { result, recorded, forgotten } = run(
      "process.stdout.write('out');process.stderr.write('err');process.exit(3)",
    );
    expect(await result).toEqual({
      exitCode: 3,
      stdout: "out",
      stderr: "err",
      timedOut: false,
      truncated: false,
    });
    expect(recorded).toHaveLength(1);
    expect(forgotten).toEqual(recorded);
  });

  it("keeps the first megabyte of a stream and says it dropped the rest", async () => {
    const { result } = run(`process.stdout.write("x".repeat(${EXEC_OUTPUT_LIMIT + 10}))`);
    const done = await result;
    expect(done.stdout).toHaveLength(EXEC_OUTPUT_LIMIT);
    expect(done.truncated).toBe(true);
  });

  it("kills a command that runs past its timeout", async () => {
    const { result } = run("setInterval(() => {}, 1000)", 300);
    expect(await result).toMatchObject({ exitCode: null, timedOut: true });
  });
});
