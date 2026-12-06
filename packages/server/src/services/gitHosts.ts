import type { GitHostKind, PullRequest } from "@codeforge/contracts";
import { type CliResult, runCli } from "./cli.ts";

/** How to run a host's CLI (tests run a stand-in script). */
export interface HostCli {
  file: string;
  prefix: string[];
}

interface PullRequestDraft {
  title: string;
  body: string;
  baseBranch?: string | undefined;
  draft: boolean;
}

/**
 * Everything host-specific about pull requests (07): its CLI, sign-in check, and how it opens and
 * reads a request. The user's own CLI holds the sign-in; CodeForge stores no tokens.
 */
export interface GitHost {
  kind: GitHostKind;
  installed(cwd: string): Promise<boolean>;
  /** Signed in to this host name, checked passively. */
  signedIn(cwd: string, hostname: string): Promise<boolean>;
  /** The open request for the current branch, if any. */
  view(cwd: string): Promise<PullRequest | null>;
  create(cwd: string, draft: PullRequestDraft): Promise<CliResult>;
}

/**
 * The host name in a remote URL: `https://host/…`, `ssh://user@host:port/…`, or the scp-like
 * `user@host:path`. Local paths and `file://` remotes have none.
 */
export function remoteHostname(url: string): string | null {
  const trimmed = url.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).hostname.toLowerCase() || null;
    } catch {
      return null;
    }
  }
  // A single letter before the colon is a Windows drive, not a host.
  const scp = /^(?:[^@/\s]+@)?([^:/\s]{2,}):/.exec(trimmed);
  return scp?.[1]?.toLowerCase() ?? null;
}

/** A host told by its name: github.com and GitHub Enterprise names, gitlab.com and GitLab names. */
export function hostByName(hostname: string): GitHostKind | null {
  const labels = hostname.toLowerCase().split(/[.-]/);
  if (labels.includes("github")) return "github";
  if (labels.includes("gitlab")) return "gitlab";
  return null;
}

const counted = (outcomes: string[]): PullRequest["checks"] => {
  const checks = { passed: 0, failed: 0, pending: 0 };
  for (const raw of outcomes) {
    const outcome = raw.toUpperCase();
    if (["SUCCESS", "NEUTRAL", "SKIPPED", "MANUAL"].includes(outcome)) checks.passed += 1;
    else if (
      [
        "FAILURE",
        "FAILED",
        "ERROR",
        "CANCELLED",
        "CANCELED",
        "TIMED_OUT",
        "ACTION_REQUIRED",
      ].includes(outcome)
    )
      checks.failed += 1;
    else checks.pending += 1;
  }
  return checks;
};

/** Request states read the same for every host: OPEN, MERGED, CLOSED. */
const STATES: Record<string, string> = { opened: "OPEN", locked: "OPEN" };
const stateOf = (state: string) => STATES[state.toLowerCase()] ?? state.toUpperCase();

function json<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function github(cli: HostCli): GitHost {
  const run = (args: string[], cwd: string, timeoutMs: number) =>
    runCli(cli.file, [...cli.prefix, ...args], { cwd, timeoutMs });
  return {
    kind: "github",
    installed: async (cwd) => !(await run(["--version"], cwd, 10_000)).missing,
    signedIn: async (cwd, hostname) =>
      (await run(["auth", "status", "--hostname", hostname], cwd, 15_000)).code === 0,
    async view(cwd) {
      const out = await run(
        ["pr", "view", "--json", "url,number,state,statusCheckRollup"],
        cwd,
        30_000,
      );
      if (out.code !== 0) return null;
      const pr = json<{
        url: string;
        number: number;
        state: string;
        statusCheckRollup?: { conclusion?: string; status?: string; state?: string }[];
      }>(out.stdout);
      if (!pr) return null;
      return {
        url: pr.url,
        number: pr.number,
        state: stateOf(pr.state),
        checks: counted(
          (pr.statusCheckRollup ?? []).map((c) => c.conclusion || c.state || c.status || ""),
        ),
      };
    },
    create(cwd, draft) {
      const args = ["pr", "create", "--title", draft.title, "--body", draft.body];
      if (draft.baseBranch) args.push("--base", draft.baseBranch);
      if (draft.draft) args.push("--draft");
      return run(args, cwd, 120_000);
    },
  };
}

function gitlab(cli: HostCli): GitHost {
  const run = (args: string[], cwd: string, timeoutMs: number) =>
    runCli(cli.file, [...cli.prefix, ...args], { cwd, timeoutMs });
  return {
    kind: "gitlab",
    installed: async (cwd) => !(await run(["--version"], cwd, 10_000)).missing,
    signedIn: async (cwd, hostname) =>
      (await run(["auth", "status", "--hostname", hostname], cwd, 15_000)).code === 0,
    async view(cwd) {
      // The merge request of the current branch, as GitLab's API returns it.
      const out = await run(["mr", "view", "--output", "json"], cwd, 30_000);
      if (out.code !== 0) return null;
      const mr = json<{
        web_url: string;
        iid: number;
        state: string;
        head_pipeline?: { status?: string } | null;
      }>(out.stdout);
      if (!mr) return null;
      // GitLab reports one pipeline for the request rather than separate checks.
      const pipeline = mr.head_pipeline?.status;
      return {
        url: mr.web_url,
        number: mr.iid,
        state: stateOf(mr.state),
        checks: counted(pipeline ? [pipeline] : []),
      };
    },
    create(cwd, draft) {
      // "-" would open an editor instead of being the description.
      const body = draft.body === "-" ? "" : draft.body;
      const args = ["mr", "create", "--title", draft.title, "--description", body, "--yes"];
      if (draft.baseBranch) args.push("--target-branch", draft.baseBranch);
      if (draft.draft) args.push("--draft");
      return run(args, cwd, 120_000);
    },
  };
}

/** The hosts CodeForge knows, in the order they are asked about an unrecognized host name. */
export function createGitHosts(clis: Partial<Record<GitHostKind, HostCli>> = {}): GitHost[] {
  return [
    github(clis.github ?? { file: "gh", prefix: [] }),
    gitlab(clis.gitlab ?? { file: "glab", prefix: [] }),
  ];
}

export type HostResolution =
  | { state: "ok"; host: GitHost }
  | { state: "cli_missing" | "auth_required"; host: GitHost }
  | { state: "no_remote" | "unsupported"; host: null };

/**
 * The host a remote is on. Known names decide it. A self-hosted name that says nothing goes to
 * the first installed CLI that is signed in to it; otherwise it is not supported.
 */
export async function resolveHost(
  hosts: readonly GitHost[],
  remote: string | null,
  cwd: string,
): Promise<HostResolution> {
  if (!remote) return { state: "no_remote", host: null };
  const hostname = remoteHostname(remote);
  if (!hostname) return { state: "unsupported", host: null };
  const named = hostByName(hostname);
  const host = hosts.find((h) => h.kind === named);
  if (host) {
    if (!(await host.installed(cwd))) return { state: "cli_missing", host };
    return { state: (await host.signedIn(cwd, hostname)) ? "ok" : "auth_required", host };
  }
  for (const candidate of hosts) {
    if ((await candidate.installed(cwd)) && (await candidate.signedIn(cwd, hostname))) {
      return { state: "ok", host: candidate };
    }
  }
  return { state: "unsupported", host: null };
}
