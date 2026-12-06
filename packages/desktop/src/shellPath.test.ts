import { describe, expect, it } from "vitest";
import { resolveShellPath, type ShellPathDeps } from "./shellPath.ts";

function deps(overrides: Partial<ShellPathDeps> & { output?: string | null }) {
  let cache: string | null = null;
  const writes: string[] = [];
  const d: ShellPathDeps = {
    platform: "darwin",
    env: { PATH: "/usr/bin:/bin", SHELL: "/bin/zsh" },
    run: async () => overrides.output ?? null,
    readCache: () => cache,
    writeCache: (p) => {
      cache = p;
      writes.push(p);
    },
    ...overrides,
  };
  return { d, writes, setCache: (p: string | null) => (cache = p) };
}

describe("login-shell PATH (11)", () => {
  it("takes the login shell's PATH, ignoring what its startup files print, and caches it", async () => {
    const { d, writes } = deps({
      output: "Welcome!\n__CODEFORGE_PATH__/opt/homebrew/bin:/usr/bin__CODEFORGE_PATH__",
    });
    expect(await resolveShellPath(d)).toBe("/opt/homebrew/bin:/usr/bin:/bin");
    expect(writes).toEqual(["/opt/homebrew/bin:/usr/bin"]);
  });

  it("falls back to the last good answer without overwriting it, and never caches a failure", async () => {
    const { d, writes, setCache } = deps({ output: null });
    expect(await resolveShellPath(d)).toBe("/usr/bin:/bin");
    setCache("/Users/sam/.local/bin:/usr/bin");
    expect(await resolveShellPath(d)).toBe("/Users/sam/.local/bin:/usr/bin:/bin");
    expect(writes).toEqual([]);
  });

  it("leaves Windows alone", async () => {
    const { d } = deps({ platform: "win32", output: "__CODEFORGE_PATH__/x__CODEFORGE_PATH__" });
    expect(await resolveShellPath(d)).toBe("/usr/bin:/bin");
  });
});
