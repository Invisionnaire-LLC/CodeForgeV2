import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createGitHosts, hostByName, remoteHostname, resolveHost } from "./services/gitHosts.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "cf-hosts-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/**
 * A stand-in host CLI: it records its arguments and answers from a script of what it is signed
 * in to and which request the current branch has.
 */
interface FakeCli {
  signedIn: string[];
  view: unknown;
  createCode?: number;
}

const SCRIPT = [
  "import { appendFileSync, readFileSync } from 'node:fs';",
  "const [config, ...args] = process.argv.slice(2);",
  "const fake = JSON.parse(readFileSync(config, 'utf8'));",
  "appendFileSync(config + '.log', JSON.stringify(args) + '\\n');",
  "if (args[0] === '--version') { console.log('fake 1.0'); process.exit(0); }",
  "if (args[0] === 'auth') process.exit(fake.signedIn.includes(args[3]) ? 0 : 1);",
  "if (args[1] === 'view') {",
  "  if (fake.view === null) { console.error('no request for this branch'); process.exit(1); }",
  "  console.log(JSON.stringify(fake.view)); process.exit(0);",
  "}",
  "if (args[1] === 'create') { console.log('https://example.invalid/new'); process.exit(fake.createCode ?? 0); }",
  "process.exit(2);",
].join("\n");

async function cli(name: string, fake: FakeCli) {
  const script = path.join(dir, "fake-cli.mjs");
  await writeFile(script, SCRIPT);
  const config = path.join(dir, `${name}.json`);
  await writeFile(config, JSON.stringify(fake));
  return {
    cli: { file: process.execPath, prefix: [script, config] },
    calls: async () =>
      (await readFile(`${config}.log`, "utf8").catch(() => ""))
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[]),
  };
}

const missing = () => ({ file: path.join(dir, "no-such-cli.exe"), prefix: [] });

describe("Git hosts (M8)", () => {
  it("reads the host name from https, ssh and scp-like remotes; local paths have none", () => {
    expect(remoteHostname("https://github.com/acme/app.git")).toBe("github.com");
    expect(remoteHostname("https://user@GitLab.example.org:8443/group/sub/app.git")).toBe(
      "gitlab.example.org",
    );
    expect(remoteHostname("ssh://git@git.example.org:2222/acme/app.git")).toBe("git.example.org");
    expect(remoteHostname("git@gitlab.com:group/app.git")).toBe("gitlab.com");
    expect(remoteHostname("github.com:acme/app.git")).toBe("github.com");
    expect(remoteHostname("/srv/repos/app.git")).toBeNull();
    expect(remoteHostname("C:/repos/app.git")).toBeNull();
    expect(remoteHostname("file:///srv/repos/app.git")).toBeNull();
  });

  it("tells GitHub and GitLab by name, including their self-hosted names", () => {
    expect(hostByName("github.com")).toBe("github");
    expect(hostByName("ssh.github.com")).toBe("github");
    expect(hostByName("github.acme.com")).toBe("github");
    expect(hostByName("gitlab.com")).toBe("gitlab");
    expect(hostByName("code-gitlab.acme.org")).toBe("gitlab");
    expect(hostByName("git.acme.org")).toBeNull();
    expect(hostByName("notgithub.io")).toBeNull();
  });

  it("checks the named host's CLI: missing, signed out, then ready for that host name", async () => {
    const gitlab = await cli("glab", { signedIn: ["gitlab.acme.org"], view: null });
    const hosts = createGitHosts({ github: missing(), gitlab: gitlab.cli });
    expect(await resolveHost(hosts, "https://github.com/a/b.git", dir)).toMatchObject({
      state: "cli_missing",
      host: { kind: "github" },
    });
    expect(await resolveHost(hosts, "git@gitlab.com:a/b.git", dir)).toMatchObject({
      state: "auth_required",
      host: { kind: "gitlab" },
    });
    expect(await resolveHost(hosts, "https://gitlab.acme.org/a/b.git", dir)).toMatchObject({
      state: "ok",
      host: { kind: "gitlab" },
    });
    expect(await gitlab.calls()).toContainEqual([
      "auth",
      "status",
      "--hostname",
      "gitlab.acme.org",
    ]);
    expect(await resolveHost(hosts, null, dir)).toEqual({ state: "no_remote", host: null });
  });

  it("a self-hosted name that says nothing goes to the CLI signed in to it, else is unsupported", async () => {
    const github = await cli("gh", { signedIn: ["github.com"], view: null });
    const gitlab = await cli("glab", { signedIn: ["git.acme.org"], view: null });
    const hosts = createGitHosts({ github: github.cli, gitlab: gitlab.cli });
    expect(await resolveHost(hosts, "git@git.acme.org:team/app.git", dir)).toMatchObject({
      state: "ok",
      host: { kind: "gitlab" },
    });
    expect(await resolveHost(hosts, "https://code.other.org/app.git", dir)).toEqual({
      state: "unsupported",
      host: null,
    });
    expect(await resolveHost(hosts, "/srv/repos/app.git", dir)).toEqual({
      state: "unsupported",
      host: null,
    });
  });

  it("reads a GitLab merge request and its pipeline, and opens one without prompts", async () => {
    const gitlab = await cli("glab", {
      signedIn: ["gitlab.com"],
      view: {
        web_url: "https://gitlab.com/a/b/-/merge_requests/12",
        iid: 12,
        state: "opened",
        head_pipeline: { status: "failed" },
      },
    });
    const host = createGitHosts({ gitlab: gitlab.cli }).find((h) => h.kind === "gitlab");
    if (!host) throw new Error("no GitLab host");
    expect(await host.view(dir)).toEqual({
      url: "https://gitlab.com/a/b/-/merge_requests/12",
      number: 12,
      state: "OPEN",
      checks: { passed: 0, failed: 1, pending: 0 },
    });
    await host.create(dir, { title: "Add things", body: "-", baseBranch: "main", draft: true });
    expect((await gitlab.calls()).at(-1)).toEqual([
      "mr",
      "create",
      "--title",
      "Add things",
      "--description",
      "",
      "--yes",
      "--target-branch",
      "main",
      "--draft",
    ]);
  });

  it("reads a GitHub pull request and its checks", async () => {
    const github = await cli("gh", {
      signedIn: ["github.com"],
      view: {
        url: "https://github.com/a/b/pull/7",
        number: 7,
        state: "MERGED",
        statusCheckRollup: [
          { conclusion: "SUCCESS" },
          { status: "IN_PROGRESS" },
          { state: "ERROR" },
        ],
      },
    });
    const host = createGitHosts({ github: github.cli }).find((h) => h.kind === "github");
    expect(await host?.view(dir)).toEqual({
      url: "https://github.com/a/b/pull/7",
      number: 7,
      state: "MERGED",
      checks: { passed: 1, failed: 1, pending: 1 },
    });
  });
});
