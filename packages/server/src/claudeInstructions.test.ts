import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { noopLogger } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeInstructions } from "./claudeInstructions.ts";

describe("CLAUDE.md for Claude sessions (decision 345)", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "codeforge-instructions-"));
    mkdirSync(path.join(root, "repo", ".git"), { recursive: true });
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function write(place: string, text: string) {
    const file = path.join(root, place);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  /** The instructions' texts in order, without the paths before them. */
  function texts(cwd = "repo", account = "home") {
    const all = claudeInstructions(
      path.join(root, cwd),
      path.join(root, account),
      noopLogger,
      path.join(root, "home"),
    );
    return all === null ? null : [...all.matchAll(/^Contents of .*:\n\n(.*)/gm)].map((m) => m[1]);
  }

  it("gives none when there are no files", () => {
    expect(texts()).toBeNull();
  });

  it("reads the user's, then the project's from its root down, and nothing above it", () => {
    write("CLAUDE.md", "above");
    write("home/CLAUDE.md", "user");
    write("repo/CLAUDE.md", "root");
    write("repo/.claude/CLAUDE.md", "dot");
    write("repo/CLAUDE.local.md", "local");
    write("repo/app/CLAUDE.md", "app");
    expect(texts("repo/app")).toEqual(["user", "root", "dot", "local", "app"]);
  });

  it("uses the account's own file, or the default folder's when it has none", () => {
    write("home/CLAUDE.md", "default");
    expect(texts("repo", "work")).toEqual(["default"]);
    write("work/CLAUDE.md", "work");
    expect(texts("repo", "work")).toEqual(["work"]);
  });

  it("follows imports once each, but not those in code", () => {
    write("repo/CLAUDE.md", "@AGENTS.md\nSee `@code.md`.\n```\n@fenced.md\n```\nAsk @someone.");
    write("repo/AGENTS.md", "agents, with @docs/more.md.");
    write("repo/docs/more.md", "more @../CLAUDE.md");
    write("repo/code.md", "code");
    write("repo/fenced.md", "fenced");
    expect(texts()).toEqual(["@AGENTS.md", "agents, with @docs/more.md.", "more @../CLAUDE.md"]);
  });

  it("keeps a project from bringing in files outside it; the user's own file may", () => {
    write("secret.md", "secret");
    write("repo/CLAUDE.md", "project @../secret.md @link.md");
    symlinkSync(path.join(root, "secret.md"), path.join(root, "repo", "link.md"));
    expect(texts()).toEqual(["project @../secret.md @link.md"]);
    write("home/CLAUDE.md", "user @../secret.md");
    expect(texts()?.slice(0, 2)).toEqual(["user @../secret.md", "secret"]);
  });

  it("leaves out a file too large to be instructions", () => {
    write("home/CLAUDE.md", "user");
    write("repo/CLAUDE.md", "x".repeat(256 * 1024 + 1));
    expect(texts()).toEqual(["user"]);
  });
});
