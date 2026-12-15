import { execFile } from "node:child_process";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  type WriteStream,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import {
  ACP_CUSTOM,
  acpAgent,
  acpAgentId,
  type InstanceId,
  type InstanceView,
  type ModelCatalog,
  type ThreadId,
  type UsageLimit,
} from "@codeforge/contracts";
import {
  type Capabilities,
  CLAUDE_INSTANCE_ID,
  CODEX_INSTANCE_ID,
  type Engine,
  type InstanceLookup,
  type KeepImage,
  type ProviderAdapter,
  REPLAY_INSTANCE_ID,
  type ReadModel,
} from "@codeforge/core";
import {
  type AcpHost,
  type AcpProbe,
  acpCapabilities,
  createAcpAdapter,
  probeAcp,
} from "@codeforge/providers-acp";
import {
  type ClaudeHost,
  createClaudeAdapter,
  type FixtureEntry,
  probeClaudeModels,
  sanitizeFixtureEntry,
} from "@codeforge/providers-claude";
import {
  type CodexChild,
  type CodexHost,
  createCodexAdapter,
  probeCodex,
  readCodexLimits,
} from "@codeforge/providers-codex";
import type { IdGenerator, Logger, RpcChild } from "@codeforge/shared";
import type { AccountEnv } from "./accountEnv.ts";
import { bundledCatalog } from "./catalog.ts";
import { carryConversation, claudeCompanion, claudeLocate, codexLocate } from "./conversations.ts";
import { byModelName, gatewayHost, readGatewayModels } from "./gatewayModels.ts";
import { createLocalMcpState } from "./mcp/localMcpState.ts";
import type { LocalMcpEntry } from "./mcp/localServers.ts";
import type { ProcessHost } from "./processes.ts";
import { agentTokens } from "./usage/agentTokens.ts";

/** How an ACP account starts its agent: the registry's command, or the account's own (M8). */
export function acpLaunch(
  instance: Pick<InstanceView, "kind" | "binaryPath" | "launchArgs">,
): { command: string; args: readonly string[] } | null {
  const agent = acpAgent(instance.kind);
  if (!agent && acpAgentId(instance.kind) !== ACP_CUSTOM) return null;
  const command = instance.binaryPath ?? agent?.command;
  if (!command) return null;
  return { command, args: instance.launchArgs ?? agent?.args ?? [] };
}

/**
 * Variables a terminal sign-in method may not set without the user's approval (spec,
 * authentication: launch safety): they change what runs or whom it trusts.
 */
const UNSAFE_AUTH_VARIABLE =
  /^(PATH|PATHEXT|LD_.*|DYLD_.*|NODE_OPTIONS|PYTHONPATH|PYTHONSTARTUP|BASH_ENV|ENV|ZDOTDIR|HTTPS?_PROXY|ALL_PROXY|NO_PROXY|SSL_CERT_FILE|SSL_CERT_DIR|NODE_EXTRA_CA_CERTS|REQUESTS_CA_BUNDLE)$/i;

/** One word for the setup terminal's shell, quoted only when it needs to be. */
function shellWord(word: string, platform: NodeJS.Platform = process.platform): string {
  if (/^[\w@%+=:,./\\-]+$/.test(word)) return word;
  return platform === "win32"
    ? `"${word.replace(/"/g, '\\"')}"`
    : `'${word.replace(/'/g, "'\\''")}'`;
}

export type ProviderKind = "claude" | "codex";

/** Oldest CLIs the adapters we ship can drive (notes/spikes). */
const MIN_VERSION: Record<ProviderKind, readonly number[]> = {
  claude: [2, 1, 326],
  codex: [0, 174, 0],
};

/** The variable each CLI documents for its config home (05, instance management). */
const HOME_VARIABLE: Record<ProviderKind, string> = {
  claude: "CLAUDE_CONFIG_DIR",
  codex: "CODEX_HOME",
};

/** Each CLI's own default home, for proposing new account folders. */
const DEFAULT_HOME: Record<ProviderKind, string> = { claude: ".claude", codex: ".codex" };

const LABEL: Record<string, string> = { claude: "Claude Code", codex: "Codex", replay: "Replay" };

function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function run(
  file: string,
  args: string[],
  timeoutMs: number,
  env?: NodeJS.ProcessEnv,
): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, windowsHide: true, ...(env ? { env } : {}) },
      (error, stdout) => resolve({ ok: !error, stdout: stdout?.toString() ?? "" }),
    );
  });
}

export interface DetectedCli {
  path: string;
  version: string;
  supported: boolean;
}

/**
 * npm installs Codex as a .cmd shim on Windows; Node cannot spawn shims without a shell, so find
 * the native executable the package ships.
 */
function codexNativeBinary(shim: string): string | null {
  const dir = path.dirname(shim);
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  const triple = arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc";
  const pkg = path.join(dir, "node_modules", "@openai", "codex");
  const candidates = [
    path.join(
      pkg,
      "node_modules",
      "@openai",
      `codex-win32-${arch}`,
      "vendor",
      triple,
      "bin",
      "codex.exe",
    ),
    path.join(pkg, "vendor", triple, "codex", "codex.exe"),
    path.join(pkg, "vendor", triple, "bin", "codex.exe"),
  ];
  return candidates.find((c) => existsSync(c)) ?? null;
}

/** Passive detection: locate the executable and read `--version`. No login, no session. */
export async function detectCli(
  kind: ProviderKind,
  platform: NodeJS.Platform = process.platform,
): Promise<DetectedCli | null> {
  const locate =
    platform === "win32" ? await run("where.exe", [kind], 5000) : await run("which", [kind], 5000);
  const candidates = locate.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let file: string | null =
    candidates.find((c) => platform !== "win32" || c.toLowerCase().endsWith(".exe")) ?? null;
  if (!file && platform === "win32" && kind === "codex") {
    const shim = candidates.find((c) => c.toLowerCase().endsWith(".cmd"));
    file = shim ? codexNativeBinary(shim) : null;
  }
  if (!file) return null;
  return probeCli(kind, file);
}

/**
 * Where a command runs from: a path as given, or the first match on the PATH. On Windows only a
 * native executable counts, since Node cannot start an npm .cmd shim without a shell.
 */
export async function locate(
  command: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  if (/[\\/]/.test(command)) return existsSync(command) ? command : null;
  const found =
    platform === "win32"
      ? await run("where.exe", [command], 5000)
      : await run("which", [command], 5000);
  const candidates = found.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  return candidates.find((c) => platform !== "win32" || c.toLowerCase().endsWith(".exe")) ?? null;
}

/** A CLI at a known path: its version, and whether it is new enough. Null when it does not run. */
async function probeCli(kind: ProviderKind, file: string): Promise<DetectedCli | null> {
  const output = await run(file, ["--version"], 10_000);
  const match = output.stdout.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  const parts = match.slice(1, 4).map(Number);
  return {
    path: file,
    version: match.slice(1, 4).join("."),
    supported: compareVersions(parts, MIN_VERSION[kind]) >= 0,
  };
}

/**
 * The provider child's environment: the server's own, minus variables that would make the agent
 * misbehave (05, child environment): Electron's run-as-Node switch, markers a provider CLI sets on
 * its own children (so a server started inside an agent session does not join it), CodeForge's
 * own settings, and every account's home variable (an account sets only its own, 05 rule 5).
 */
export function childEnvironment(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(env)) {
    if (key === "ELECTRON_RUN_AS_NODE" || key === "CLAUDECODE") continue;
    if (/^CLAUDE_CODE_(ENTRYPOINT|SSE_PORT|SESSION|EXECPATH)/.test(key)) continue;
    if (key === "CLAUDE_AGENT_SDK_VERSION" || key.startsWith("CODEFORGE_")) continue;
    if (key === "CLAUDE_CONFIG_DIR" || key === "CODEX_HOME") continue;
    out[key] = value;
  }
  return out;
}

/** What a process needs from the system to run at all, kept under an allowlist too. */
const SYSTEM_VARIABLES = new Set(
  [
    "PATH",
    "PATHEXT",
    "HOME",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "COMMONPROGRAMFILES",
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "WINDIR",
    "COMSPEC",
    "OS",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
    "TEMP",
    "TMP",
    "TMPDIR",
    "USER",
    "USERNAME",
    "LOGNAME",
    "SHELL",
    "LANG",
    "TERM",
    "TZ",
  ].map((v) => v.toUpperCase()),
);

const allowed = (key: string, allowlist: readonly string[]) => {
  const upper = key.toUpperCase();
  if (SYSTEM_VARIABLES.has(upper) || upper.startsWith("LC_") || upper.startsWith("XDG_"))
    return true;
  return allowlist.some((entry) => {
    const pattern = entry.trim().toUpperCase();
    return pattern.endsWith("*") ? upper.startsWith(pattern.slice(0, -1)) : upper === pattern;
  });
};

/**
 * One account's environment: the cleaned base plus its own home variable, when it has one. With
 * an allowlist, only the system's essentials and the listed variables (a trailing `*` matches a
 * prefix) reach the CLI (05 rule 5). Values set on the account come last and win over the
 * server's own, whatever the allowlist (decision 292).
 */
export function instanceEnvironment(
  kind: string,
  homeDir: string | null,
  base: NodeJS.ProcessEnv,
  allowlist: readonly string[] | null = null,
  values: Readonly<Record<string, string>> = {},
): Record<string, string | undefined> {
  const cleaned = childEnvironment(base);
  const env = allowlist
    ? Object.fromEntries(Object.entries(cleaned).filter(([key]) => allowed(key, allowlist)))
    : cleaned;
  Object.assign(env, values);
  if (homeDir && (kind === "claude" || kind === "codex")) env[HOME_VARIABLE[kind]] = homeDir;
  return env;
}

/**
 * The catalog a Claude account should have, when it differs from the one it has: its own list
 * when it has one (decision 292), else the bundled manifest when the account has none, had its
 * own, or has an older bundled copy. A provider's own list is never replaced.
 */
export function claudeCatalogChange(
  instance: Pick<InstanceView, "catalog" | "customModels">,
  now: number,
): ModelCatalog | null {
  const current = instance.catalog;
  if (instance.customModels.length > 0) {
    const ids = current?.source === "account" ? current.models.map((m) => m.id) : null;
    const same = JSON.stringify(ids) === JSON.stringify(instance.customModels);
    return same ? null : accountCatalog(instance.customModels, now);
  }
  const bundled = bundledCatalog("claude");
  const stale =
    !current ||
    current.source === "account" ||
    (current.source === "bundled" && current.updatedAt < bundled.updatedAt);
  return stale ? bundled : null;
}

/**
 * A Claude account's own model list as its catalog (decision 292): the ids as given, the first
 * one the default, no effort levels (a gateway's models take none CodeForge can know).
 */
export function accountCatalog(models: readonly string[], now: number): ModelCatalog {
  // Listed alphabetically; the account's first model stays its default (decision 295).
  return {
    models: [...models].sort(byModelName).map((id) => ({
      id,
      label: id,
      isDefault: id === models[0],
      efforts: [],
      defaultEffort: null,
    })),
    agentModes: [],
    defaultAgentMode: null,
    source: "account",
    updatedAt: now,
  };
}

/** The folder an account's CLI uses: its own, or the CLI's default. */
const homeOf = (kind: ProviderKind, homeDir: string | null) =>
  homeDir ?? path.join(homedir(), DEFAULT_HOME[kind]);

/**
 * An account's folder as it is stored (decision 263): `~` expanded, absolute, without a trailing
 * separator, and the CLI's own default folder as "" (none), since that is the folder an account
 * without one uses. "" stays "" (no folder). Other kinds keep what was typed.
 */
export function normalizeHome(kind: string, raw: string, home: string = homedir()): string {
  const typed = raw.trim();
  if (!typed || !(kind in DEFAULT_HOME)) return typed;
  const expanded = typed === "~" ? home : typed.replace(/^~(?=[\\/])/, home);
  const resolved = path.resolve(expanded);
  const defaultHome = path.join(home, DEFAULT_HOME[kind as ProviderKind]);
  return resolved.toLowerCase() === defaultHome.toLowerCase() ? "" : resolved;
}

/**
 * A terminal's environment for a thread (decision 266): the server's own, with the config folder
 * of the thread's account in place of any other, so `claude` or `codex` typed there runs as the
 * account the thread runs on. Nothing else changes: it stays the user's shell.
 */
export function threadShellEnvironment(
  base: NodeJS.ProcessEnv,
  account: Pick<InstanceView, "kind" | "homeDir"> | null,
): NodeJS.ProcessEnv {
  const env = { ...base };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CODEX_HOME;
  const kind = account?.kind;
  if (account?.homeDir && (kind === "claude" || kind === "codex")) {
    env[HOME_VARIABLE[kind]] = account.homeDir;
  }
  return env;
}

/** A folder for a new account: the CLI's default home plus a slug of the name, never reused. */
export function proposeHome(
  kind: string,
  name: string,
  taken: readonly string[],
  exists: (path: string) => boolean = existsSync,
): string {
  const base = DEFAULT_HOME[kind as ProviderKind] ?? `.${kind}`;
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const stem = path.join(homedir(), slug ? `${base}-${slug}` : base);
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let candidate = stem;
  for (let n = 2; used.has(candidate.toLowerCase()) || exists(candidate); n += 1) {
    candidate = `${stem}-${n}`;
  }
  return candidate;
}

/** The login command a setup terminal types (but does not run) for an account (05). */
/** The sign-in command, run through the account's own CLI when it names one. */
export function loginCommand(kind: string, binaryPath: string | null = null): string {
  const exe = binaryPath ? (/\s/.test(binaryPath) ? `"${binaryPath}"` : binaryPath) : kind;
  return kind === "codex" ? `${exe} login` : kind === "claude" ? `${exe} auth login` : "";
}

/**
 * Writes one JSONL fixture per session when `CODEFORGE_RECORD_FIXTURES` names a folder.
 * Paths are rewritten so fixtures never carry the machine's folders or user name.
 */
function createRecorder(dir: string | undefined, logger: Logger) {
  if (!dir) return undefined;
  mkdirSync(dir, { recursive: true });
  const files = new Map<string, WriteStream>();
  const home = homedir();
  const username = userInfo().username;
  return (session: { sessionId: string; cwd: string }, entry: FixtureEntry) => {
    let file = files.get(session.sessionId);
    if (!file) {
      const name = `claude-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`;
      file = createWriteStream(path.join(dir, name), { flags: "a" });
      files.set(session.sessionId, file);
      logger.info("recording fixture", { file: name });
    }
    const safe = sanitizeFixtureEntry(entry, { cwd: session.cwd, home, username });
    file.write(`${JSON.stringify(safe)}\n`);
    if (entry.t === "exit") {
      file.end();
      files.delete(session.sessionId);
    }
  };
}

const NO_CAPABILITIES: InstanceView["capabilities"] = {
  resume: false,
  steer: false,
  rollback: "none",
  runtimeModes: [],
  liveModelChange: false,
  usage: false,
  attachments: { images: false, files: false },
  rollbackPastCompaction: false,
  oneShot: false,
};

const capabilityView = (c: Capabilities): InstanceView["capabilities"] => ({
  resume: c.resume,
  steer: c.steer,
  rollback: c.rollback,
  runtimeModes: [...c.runtimeModes],
  liveModelChange: c.liveModelChange ?? false,
  usage: c.usage ?? false,
  attachments: c.attachments ?? { images: false, files: false },
  rollbackPastCompaction: c.rollbackPastCompaction ?? false,
  oneShot: c.oneShot ?? false,
});

/**
 * Claude keeps a conversation as `<config>/projects/<project folder>/<session id>.jsonl`. Session
 * ids are unique, so any project folder will do. A folder that cannot be read rejects: unsure is
 * not gone (05 rule 15).
 */
export async function claudeConversationExists(configDir: string, id: string): Promise<boolean> {
  return (await claudeConversationFile(configDir, id)) !== null;
}

const claudeConversationFile = (configDir: string, id: string) => claudeLocate(id)(configDir);

const COST_STATE = Buffer.from('"type":"cost-state"');
const NEWLINE = 0x0a;

/**
 * The running cost Claude Code saved in a conversation: when a process ends it appends a
 * `cost-state` entry, and the next process to resume the conversation starts its totals from the
 * last one. Null when the conversation holds none, as a new one or a rollback's fork does.
 * Read without holding the file, or its long lines, as text.
 */
export async function claudeRestoredCost(configDir: string, id: string): Promise<number | null> {
  const file = await claudeConversationFile(configDir, id);
  if (!file) return null;
  let cost: number | null = null;
  const take = (line: Buffer) => {
    if (!line.includes(COST_STATE)) return;
    let entry: unknown;
    try {
      entry = JSON.parse(line.toString("utf8"));
    } catch {
      return;
    }
    const state = entry as { type?: unknown; totalCostUSD?: unknown } | null;
    if (state?.type !== "cost-state" || typeof state.totalCostUSD !== "number") return;
    if (Number.isFinite(state.totalCostUSD) && state.totalCostUSD >= 0) cost = state.totalCostUSD;
  };
  let held: Buffer[] = [];
  for await (const chunk of createReadStream(file, {
    highWaterMark: 1 << 20,
  }) as AsyncIterable<Buffer>) {
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(NEWLINE, start);
      if (end === -1) break;
      const piece = chunk.subarray(start, end);
      if (held.length > 0) {
        take(Buffer.concat([...held, piece]));
        held = [];
      } else take(piece);
      start = end + 1;
    }
    if (start < chunk.length) held.push(chunk.subarray(start));
  }
  // A last line without its newline is still being written, and is not an entry yet.
  return cost;
}

/** The built-in accounts a fresh install starts with. */
export function builtinInstances(): InstanceView[] {
  const base = {
    enabled: true,
    available: false,
    detail: "Checking…",
    homeDir: null,
    authState: "unknown" as const,
    identity: null,
    cliVersion: null,
    catalog: null,
    capabilities: NO_CAPABILITIES,
    limits: [],
    binaryPath: null,
    envAllowlist: null,
    launchArgs: null,
    accentColor: null,
    mark: null,
    connectors: [],
    connectorsOff: { all: false, names: [] },
    localMcp: [],
    localMcpOn: [],
    customModels: [],
    gateway: null,
    hiddenModels: [],
    logo: null,
  };
  return [
    { ...base, id: CLAUDE_INSTANCE_ID, kind: "claude", label: "Claude Code", sortOrder: 0 },
    { ...base, id: CODEX_INSTANCE_ID, kind: "codex", label: "Codex", sortOrder: 1 },
    { ...base, id: REPLAY_INSTANCE_ID, kind: "replay", label: "Replay (scripted)", sortOrder: 2 },
  ];
}

export interface ProviderRegistry {
  lookup: InstanceLookup;
  adapterFor(id: InstanceId): ProviderAdapter | null;
  /** Records which CLI each account can use (and its capabilities), passively. */
  refreshHealth(): void;
  /** Passive sign-in check, which also reads the CLI's model list. */
  checkAuth(id: InstanceId): Promise<void>;
  refreshCatalog(id: InstanceId): Promise<void>;
  /** A Codex account's usage windows, read between turns (decision 265); null when it cannot. */
  readLimits(id: InstanceId): Promise<UsageLimit[] | null>;
  /** Brings the account's open sessions to its connectors' new off-list (decision 272). */
  connectorsChanged(id: InstanceId): Promise<void>;
  /** Brings the account's open sessions to its turned-on local MCP servers (decision 280). */
  localMcpChanged(id: InstanceId): Promise<void>;
  /** The hosts of a thread's local MCP servers that run elsewhere, by name (decision 327). */
  localMcpHosts(threadId: ThreadId): Record<string, string>;
  /** The environment and login command for an account's setup terminal. */
  setup(id: InstanceId): { command: string; env: Record<string, string | undefined> } | null;
}

export interface RegistryDeps {
  read: ReadModel;
  replay: ProviderAdapter;
  /** Detected CLIs per kind (null: not installed). */
  clis: Readonly<Record<ProviderKind, DetectedCli | null>>;
  logger: Logger;
  env: NodeJS.ProcessEnv;
  recordDir?: string | undefined;
  processes: ProcessHost;
  ids: IdGenerator;
  appVersion: string;
  /** Keeps a copy of an image an agent reports (decision 329); none are shown when left out. */
  keepImage?: KeepImage;
  /**
   * Reads the MCP servers set up on this machine for Claude Code and the Claude desktop app
   * (decision 280). Left out, Claude accounts list none: tests and replay-only runs.
   */
  localMcp?: () => LocalMcpEntry[];
  /** The plugin of this machine's skills, for every Claude account (decision 343). */
  skillsPlugin?: () => string | null;
  /** The CLAUDE.md text for a folder and an account's config folder (decision 345). */
  claudeInstructions?: (cwd: string, accountDir: string) => string | null;
  /** Set once the engine exists (it needs `lookup` first). */
  engine?: Engine;
  /** Variables set on each account (decision 292); none when left out. */
  accountEnv?: Pick<AccountEnv, "values" | "digest">;
  /** Reads a gateway's model list (decision 293); the global `fetch` when left out. */
  fetch?: typeof fetch;
}

/**
 * Accounts are data (05 instance management): each has its own adapter, built from its kind, its
 * CLI and its home folder, and rebuilt when those change. Nothing mutable is shared between two
 * accounts of one kind.
 */
export function createProviderRegistry(deps: RegistryDeps): ProviderRegistry & {
  attach(engine: Engine): void;
  /**
   * Stops the checks still in flight (a CLI or ACP agent probe) from reading the store once
   * the server stops, or fails to start: the database is closed by then.
   */
  close(): void;
} {
  const { read, logger } = deps;
  let closed = false;
  const adapters = new Map<InstanceId, { key: string; adapter: ProviderAdapter }>();
  /** The variables set on an account, for its CLI only (decision 292). */
  const valuesOf = (instance: InstanceView) => deps.accountEnv?.values(instance.id) ?? {};
  const digestOf = (instance: InstanceView) => deps.accountEnv?.digest(instance.id) ?? "";
  const recorder = createRecorder(deps.recordDir, logger);
  let engine = deps.engine ?? null;

  const submit = (command: Parameters<Engine["submit"]>[1]) => {
    if (!engine) return;
    engine.submit(deps.ids.next("command"), command);
  };
  const loadLocalMcp = deps.localMcp;
  const localMcp = loadLocalMcp
    ? createLocalMcpState({
        instances: () => read.instances(),
        instance: (id) => read.instance(id) ?? undefined,
        load: loadLocalMcp,
        projectOf: (threadId) => read.thread(threadId)?.projectId ?? null,
        submit: (payload) => submit({ type: "instance.localMcp", payload }),
      })
    : null;

  /** A spawned child as the JSON-RPC adapters see it: decoded text, one exit report. */
  function rpcChild(
    command: string,
    args: readonly string[],
    cwd: string,
    env: Record<string, string | undefined>,
    kind: string,
  ): RpcChild {
    const child = deps.processes.spawn({ command, args: [...args], cwd, env, kind });
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    let exited = false;
    const exitListeners: ((reason: string) => void)[] = [];
    const fire = (reason: string) => {
      if (exited) return;
      exited = true;
      for (const l of exitListeners) l(reason);
    };
    child.on("exit", (code, signal) => fire(signal ? `signal ${signal}` : `exit code ${code}`));
    child.on("error", (error) => fire(`could not start: ${error.message}`));
    child.stdin?.on("error", () => {});
    return {
      pid: child.pid ?? null,
      write: (text) => child.stdin?.write(text) ?? false,
      end: () => child.stdin?.end(),
      onStdout: (l) => child.stdout?.on("data", l),
      onStderr: (l) => child.stderr?.on("data", l),
      onExit: (l) => {
        if (exited) l("exited");
        else exitListeners.push(l);
      },
    };
  }

  /** Every config folder of a provider's accounts, the CLI's default for those without one. */
  const homesOf = (kind: ProviderKind) => [
    ...new Set(read.instances().flatMap((i) => (i.kind === kind ? [homeOf(kind, i.homeDir)] : []))),
  ];

  function codexHost(cli: DetectedCli, instance: InstanceView): CodexHost {
    const { homeDir } = instance;
    const env = instanceEnvironment(
      "codex",
      homeDir,
      deps.env,
      instance.envAllowlist,
      valuesOf(instance),
    );
    return {
      executablePath: cli.path,
      env,
      carryConversation: (threadId) =>
        carryConversation({
          target: homeOf("codex", homeDir),
          homes: homesOf("codex"),
          locate: codexLocate(threadId),
        }),
      ...(deps.keepImage ? { keepImage: deps.keepImage } : {}),
      clientVersion: deps.appVersion,
      logger: logger.child({ provider: "codex" }),
      killTree: (pid) => deps.processes.killTree(pid),
      spawn: ({ args, cwd, env: childEnv }): CodexChild => {
        // Codex refuses a CODEX_HOME that does not exist yet.
        if (homeDir) mkdirSync(homeDir, { recursive: true });
        return rpcChild(cli.path, args, cwd, childEnv, "codex");
      },
    };
  }

  /**
   * ACP agents, per launch (command, arguments, environment): where the command is, and what the
   * agent advertised in a passive handshake. Undefined while being checked.
   */
  type AcpState =
    | { status: "ready"; path: string; probe: AcpProbe }
    | { status: "failed"; detail: string };
  const acpStates = new Map<string, AcpState>();
  const acpChecking = new Set<string>();
  const acpKey = (instance: InstanceView) =>
    JSON.stringify([acpLaunch(instance), instance.envAllowlist, digestOf(instance)]);

  function acpHost(instance: InstanceView, path: string): AcpHost {
    const launch = acpLaunch(instance);
    return {
      command: path,
      args: launch?.args ?? [],
      env: instanceEnvironment(
        instance.kind,
        null,
        deps.env,
        instance.envAllowlist,
        valuesOf(instance),
      ),
      clientVersion: deps.appVersion,
      logger: logger.child({ provider: "acp", instance: instance.id }),
      killTree: (pid) => deps.processes.killTree(pid),
      readAttachment: async (file) => (await readFile(file)).toString("base64"),
      spawn: ({ command, args, cwd, env }) => rpcChild(command, args, cwd, env, "acp"),
      reportCatalog: ({ models, agentModes, defaultAgentMode }) =>
        submit({
          type: "instance.catalog",
          payload: {
            instanceId: instance.id,
            catalog: { ...catalogFrom(models, "provider"), agentModes, defaultAgentMode },
          },
        }),
      reportAuth: (authState) =>
        submit({
          type: "instance.auth",
          payload: { instanceId: instance.id, authState, identity: null },
        }),
    };
  }

  /** Finds the agent's command, then shakes hands with it once (05 rule 4: no session). */
  async function checkAcp(instance: InstanceView): Promise<AcpState> {
    const launch = acpLaunch(instance);
    if (!launch) return { status: "failed", detail: "No command for this agent" };
    const path = await locate(launch.command);
    if (!path) {
      const agent = acpAgent(instance.kind);
      return {
        status: "failed",
        detail: agent?.install
          ? `${launch.command} not found; install it with: ${agent.install}`
          : `${launch.command} not found`,
      };
    }
    try {
      const probe = await probeAcp(acpHost(instance, path), homedir());
      return { status: "ready", path, probe };
    } catch (error) {
      return { status: "failed", detail: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Checks the agent again; what was known stays in use until the new answer is in. */
  function recheckAcp(instance: InstanceView) {
    const key = acpKey(instance);
    if (acpChecking.has(key)) return;
    acpChecking.add(key);
    void checkAcp(instance).then((state) => {
      acpStates.set(key, state);
      acpChecking.delete(key);
      registry.refreshHealth();
    });
  }

  function acpStateFor(instance: InstanceView): AcpState | undefined {
    const known = acpStates.get(acpKey(instance));
    if (!known) recheckAcp(instance);
    return known;
  }

  /** Accounts that name their own CLI: probed once per path; undefined while being probed. */
  const customClis = new Map<string, DetectedCli | null>();
  const probing = new Set<string>();
  function cliFor(instance: InstanceView): DetectedCli | null | undefined {
    const kind = instance.kind as ProviderKind;
    if (!instance.binaryPath) return deps.clis[kind] ?? null;
    const file = instance.binaryPath;
    if (customClis.has(file)) return customClis.get(file) ?? null;
    if (!probing.has(file)) {
      probing.add(file);
      void probeCli(kind, file)
        .catch(() => null)
        .then((cli) => {
          customClis.set(file, cli);
          probing.delete(file);
          registry.refreshHealth();
        });
    }
    return undefined;
  }

  function claudeHost(cli: DetectedCli, instance: InstanceView): ClaudeHost {
    return {
      executablePath: cli.path,
      env: instanceEnvironment(
        "claude",
        instance.homeDir,
        deps.env,
        instance.envAllowlist,
        valuesOf(instance),
      ),
      // A gateway account's own first model stands in for the CLI's default (decision 292).
      ...(instance.customModels[0] ? { defaultModel: instance.customModels[0] } : {}),
      logger: logger.child({ provider: "claude", instance: instance.id }),
      record: recorder,
      readAttachment: async (file) => (await readFile(file)).toString("base64"),
      conversationExists: (id) => claudeConversationExists(homeOf("claude", instance.homeDir), id),
      restoredCost: (id) => claudeRestoredCost(homeOf("claude", instance.homeDir), id),
      agentTokens,
      // Read when each session opens, so a session started after a switch has it (decision 272).
      connectorsOff: () => read.instance(instance.id)?.connectorsOff ?? { all: false, names: [] },
      reportConnectors: (connectors) =>
        submit({ type: "instance.connectors", payload: { instanceId: instance.id, connectors } }),
      // Read afresh when each session opens, so an edited file shows from the next thread (280).
      ...(localMcp
        ? {
            localMcp: (threadId: ThreadId) => localMcp.onFor(instance.id, threadId),
            reportLocalMcp: (list: Parameters<typeof localMcp.report>[2], threadId: ThreadId) =>
              localMcp.report(instance.id, threadId, list),
          }
        : {}),
      ...(deps.skillsPlugin ? { skillsPlugin: deps.skillsPlugin } : {}),
      instructions: (cwd) =>
        deps.claudeInstructions?.(cwd, homeOf("claude", instance.homeDir)) ?? null,
      carryConversation: async (id) => {
        await carryConversation({
          target: homeOf("claude", instance.homeDir),
          homes: homesOf("claude"),
          locate: claudeLocate(id),
          companion: claudeCompanion,
        });
      },
      killTree: (pid) => deps.processes.killTree(pid),
      spawn: (options) => {
        const child = deps.processes.spawn({
          command: options.command,
          args: options.args,
          cwd: options.cwd,
          env: options.env,
          signal: options.signal,
          kind: "claude",
        });
        child.stderr?.on("data", (chunk: Buffer) =>
          logger.debug("claude stderr", { text: chunk.toString().slice(0, 500) }),
        );
        return child as unknown as ReturnType<ClaudeHost["spawn"]>;
      },
    };
  }

  function build(instance: InstanceView): ProviderAdapter | null {
    if (instance.kind === "replay") return deps.replay;
    if (acpLaunch(instance)) {
      const state = acpStateFor(instance);
      return state?.status === "ready"
        ? createAcpAdapter(acpHost(instance, state.path), state.probe)
        : null;
    }
    const kind = instance.kind as ProviderKind;
    const cli = cliFor(instance);
    if (!cli?.supported) return null;
    if (kind === "codex") return createCodexAdapter(codexHost(cli, instance));
    return createClaudeAdapter(claudeHost(cli, instance));
  }

  function adapterFor(id: InstanceId): ProviderAdapter | null {
    const instance = read.instance(id);
    if (!instance?.enabled) return null;
    // Sessions already open keep their adapter; new ones see the account's current settings.
    const key = JSON.stringify([
      instance.kind,
      instance.homeDir,
      instance.binaryPath,
      instance.envAllowlist,
      digestOf(instance),
      instance.customModels,
      instance.binaryPath ? (customClis.get(instance.binaryPath)?.path ?? null) : null,
      instance.launchArgs,
      acpLaunch(instance) ? (acpStates.get(acpKey(instance)) ?? null) : null,
    ]);
    const cached = adapters.get(id);
    if (cached?.key === key) return cached.adapter;
    const adapter = build(instance);
    if (adapter) adapters.set(id, { key, adapter });
    else adapters.delete(id);
    return adapter;
  }

  function health(instance: InstanceView) {
    if (instance.kind === "replay") {
      return {
        available: true,
        detail: "Scripted, no tokens",
        cliVersion: null,
        capabilities: capabilityView(deps.replay.capabilities),
      };
    }
    if (acpLaunch(instance)) return acpHealth(instance);
    const kind = instance.kind as ProviderKind;
    const cli = cliFor(instance);
    const label = LABEL[kind] ?? kind;
    if (cli === undefined) {
      return {
        available: false,
        detail: "Checking…",
        cliVersion: null,
        capabilities: NO_CAPABILITIES,
      };
    }
    if (!cli) {
      return {
        available: false,
        detail: instance.binaryPath
          ? `${label} CLI not found at ${instance.binaryPath}`
          : `${label} CLI not found`,
        cliVersion: null,
        capabilities: NO_CAPABILITIES,
      };
    }
    if (!cli.supported) {
      return {
        available: false,
        detail: `${label} CLI ${cli.version} is too old; update it`,
        cliVersion: cli.version,
        capabilities: NO_CAPABILITIES,
      };
    }
    const adapter = adapterFor(instance.id) ?? build(instance);
    return {
      available: true,
      detail: `CLI ${cli.version}`,
      cliVersion: cli.version,
      capabilities: adapter ? capabilityView(adapter.capabilities) : NO_CAPABILITIES,
    };
  }

  function acpHealth(instance: InstanceView) {
    const state = acpStateFor(instance);
    if (!state) {
      return {
        available: false,
        detail: "Checking…",
        cliVersion: null,
        capabilities: NO_CAPABILITIES,
      };
    }
    if (state.status === "failed") {
      return {
        available: false,
        detail: state.detail,
        cliVersion: null,
        capabilities: NO_CAPABILITIES,
      };
    }
    const { name, version } = state.probe;
    return {
      available: true,
      detail: [name, version].filter(Boolean).join(" ") || "ACP agent",
      cliVersion: version,
      capabilities: capabilityView(acpCapabilities(state.probe)),
    };
  }

  async function claudeAuth(instance: InstanceView, cli: DetectedCli) {
    const values = valuesOf(instance);
    // A gateway account signs in with the token in its variables, not to Anthropic: the CLI
    // reports that token as its method, which says nothing about who it is (decision 294).
    const gateway = gatewayHost(values);
    const env = instanceEnvironment(
      "claude",
      instance.homeDir,
      deps.env,
      instance.envAllowlist,
      values,
    ) as NodeJS.ProcessEnv;
    const result = await run(cli.path, ["auth", "status", "--json"], 20_000, env);
    try {
      const status = JSON.parse(result.stdout) as {
        loggedIn?: boolean;
        email?: string;
        authMethod?: string;
        subscriptionType?: string;
      };
      return {
        authState: status.loggedIn ? ("ok" as const) : ("needs-login" as const),
        identity:
          status.loggedIn && !gateway
            ? (status.email ?? status.subscriptionType ?? status.authMethod ?? null)
            : null,
        gateway,
      };
    } catch {
      return { authState: "unknown" as const, identity: null, gateway };
    }
  }

  const catalogFrom = (
    models: ModelCatalog["models"],
    source: ModelCatalog["source"],
  ): ModelCatalog => ({
    models,
    agentModes: [],
    defaultAgentMode: null,
    source,
    updatedAt: Date.now(),
  });

  /**
   * The CLI's own model list, with each model's full name, as the account's catalog (decision
   * 342). An account with its own list keeps it; when the CLI cannot say, what is known stays.
   */
  async function claudeModels(instance: InstanceView): Promise<void> {
    const cli = cliFor(instance);
    let models: ModelCatalog["models"] = [];
    if (cli?.supported) {
      try {
        models = await probeClaudeModels(claudeHost(cli, instance), homedir());
      } catch (error) {
        logger.warn("the CLI's models could not be read", {
          instanceId: instance.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    // The account may have changed, or gone, while the CLI answered.
    const now = closed ? null : read.instance(instance.id);
    if (!now) return;
    const catalog =
      models.length > 0 && now.customModels.length === 0
        ? catalogFrom(models, "provider")
        : claudeCatalogChange(now, Date.now());
    if (catalog) submit({ type: "instance.catalog", payload: { instanceId: now.id, catalog } });
  }

  async function codexProbe(instance: InstanceView, cli: DetectedCli) {
    const probe = await probeCodex(codexHost(cli, instance), homedir());
    submit({
      type: "instance.auth",
      payload: {
        instanceId: instance.id,
        authState: probe.account ? "ok" : probe.requiresAuth ? "needs-login" : "ok",
        identity: probe.account?.identity ?? null,
      },
    });
    if (probe.models.length > 0) {
      submit({
        type: "instance.catalog",
        payload: { instanceId: instance.id, catalog: catalogFrom(probe.models, "provider") },
      });
    }
  }

  /**
   * An agent's terminal sign-in (spec, authentication): its own command and arguments plus the
   * method's, typed for the user to read before running. Variables that change what runs are
   * left out.
   */
  function acpSetup(instance: InstanceView) {
    const state = acpStates.get(acpKey(instance));
    const method = state?.status === "ready" ? state.probe.terminalAuth[0] : undefined;
    if (state?.status !== "ready" || !method) return null;
    const launch = acpLaunch(instance);
    const env = instanceEnvironment(instance.kind, null, deps.env, instance.envAllowlist);
    const shown: string[] = [];
    for (const [key, value] of Object.entries(method.env)) {
      if (UNSAFE_AUTH_VARIABLE.test(key) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      // POSIX shells take the variables on the typed line, where the user reads them first.
      if (process.platform === "win32") env[key] = value;
      else shown.push(`${key}=${shellWord(value)}`);
    }
    const words = [state.path, ...(launch?.args ?? []), ...method.args].map((w) => shellWord(w));
    return { command: [...shown, ...words].join(" "), env };
  }

  const registry: ProviderRegistry & { attach(engine: Engine): void; close(): void } = {
    attach(e) {
      engine = e;
    },
    close() {
      closed = true;
    },
    adapterFor,
    async connectorsChanged(id) {
      const instance = read.instance(id);
      const adapter = adapters.get(id)?.adapter;
      if (instance && adapter?.applyConnectors)
        await adapter.applyConnectors(instance.connectorsOff);
    },
    localMcpHosts(threadId) {
      return localMcp?.remoteHosts(threadId) ?? {};
    },
    async localMcpChanged(id) {
      const adapter = adapters.get(id)?.adapter;
      if (localMcp && adapter?.applyLocalMcp) {
        await adapter.applyLocalMcp((threadId) => localMcp.onFor(id, threadId));
      }
    },
    lookup: {
      get(id) {
        const instance = read.instance(id);
        if (!instance) return null;
        return {
          available: instance.available,
          enabled: instance.enabled,
          resume: instance.capabilities.resume,
          steer: instance.capabilities.steer,
          rollback: instance.capabilities.rollback,
          kind: instance.kind,
          runtimeModes: instance.capabilities.runtimeModes,
          ...(instance.catalog ? { models: instance.catalog.models.map((m) => m.id) } : {}),
          limits: instance.limits,
        };
      },
      get defaultId() {
        const usable = read.instances().filter((i) => i.enabled && i.available);
        const preferred =
          usable.find((i) => i.kind === "claude") ??
          usable.find((i) => i.kind === "codex") ??
          usable[0];
        return preferred?.id ?? REPLAY_INSTANCE_ID;
      },
    },
    refreshHealth() {
      if (closed) return;
      // At startup, once the accounts are seeded, and whenever one is added or changed (280).
      localMcp?.refresh();
      for (const instance of read.instances()) {
        const h = health(instance);
        submit({
          type: "instance.health",
          payload: {
            instanceId: instance.id,
            available: h.available,
            detail: h.detail,
            cliVersion: h.cliVersion,
            capabilities: h.capabilities,
          },
        });
        // A newer bundled manifest replaces an older bundled copy, never a provider's own list.
        const catalog =
          instance.kind === "claude" ? claudeCatalogChange(instance, Date.now()) : null;
        if (catalog)
          submit({ type: "instance.catalog", payload: { instanceId: instance.id, catalog } });
      }
    },
    async checkAuth(id) {
      if (closed) return;
      const instance = read.instance(id);
      if (!instance || instance.kind === "replay") return;
      if (acpLaunch(instance)) {
        // ACP has no passive sign-in check: look for the agent again (it may be installed now).
        // Sign-in shows when a session opens or the agent asks for it.
        recheckAcp(instance);
        return;
      }
      const cli = cliFor(instance);
      if (!cli?.supported) return;
      try {
        if (instance.kind === "codex") {
          await codexProbe(instance, cli);
        } else {
          const auth = await claudeAuth(instance, cli);
          submit({ type: "instance.auth", payload: { instanceId: id, ...auth } });
          if (instance.customModels.length === 0) await claudeModels(instance);
        }
      } catch (error) {
        logger.warn("auth check failed", {
          instanceId: id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
    async readLimits(id) {
      const instance = read.instance(id);
      if (!instance || instance.kind !== "codex") return null;
      const cli = cliFor(instance);
      if (!cli?.supported) return null;
      return readCodexLimits(codexHost(cli, instance), homedir());
    },
    async refreshCatalog(id) {
      if (closed) return;
      const instance = read.instance(id);
      if (!instance) return;
      if (instance.kind === "claude") {
        // A gateway account lists the gateway's own models (decision 293): they become its list,
        // which the user can still trim or reorder in the account form.
        const listed = await readGatewayModels(
          valuesOf(instance),
          instance.customModels,
          deps.fetch,
        );
        const models = listed ?? instance.customModels;
        if (listed && JSON.stringify(listed) !== JSON.stringify(instance.customModels)) {
          submit({ type: "instance.update", payload: { instanceId: id, customModels: listed } });
        }
        if (models.length === 0) {
          await claudeModels(instance);
          return;
        }
        const catalog = accountCatalog(models, Date.now());
        submit({ type: "instance.catalog", payload: { instanceId: id, catalog } });
        return;
      }
      if (instance.kind === "codex") {
        const cli = cliFor(instance);
        if (cli?.supported) await codexProbe(instance, cli);
      }
    },
    setup(id) {
      const instance = read.instance(id);
      if (instance && acpLaunch(instance)) return acpSetup(instance);
      if (!instance || (instance.kind !== "claude" && instance.kind !== "codex")) return null;
      // A gateway account signs in with its token; the CLI's login is Anthropic's (decision 294).
      if (instance.gateway) return null;
      if (instance.homeDir) mkdirSync(instance.homeDir, { recursive: true });
      return {
        command: loginCommand(instance.kind, instance.binaryPath),
        env: instanceEnvironment(instance.kind, instance.homeDir, deps.env, instance.envAllowlist),
      };
    },
  };
  return registry;
}
