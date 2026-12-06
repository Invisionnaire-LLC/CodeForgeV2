import { execFile } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, type WriteStream } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import path from "node:path";
import type { InstanceId, InstanceView, ModelCatalog } from "@codeforge/contracts";
import {
  type Capabilities,
  CLAUDE_INSTANCE_ID,
  CODEX_INSTANCE_ID,
  type Engine,
  type InstanceLookup,
  type ProviderAdapter,
  REPLAY_INSTANCE_ID,
  type ReadModel,
} from "@codeforge/core";
import {
  createClaudeAdapter,
  type FixtureEntry,
  sanitizeFixtureEntry,
} from "@codeforge/providers-claude";
import {
  type CodexChild,
  type CodexHost,
  createCodexAdapter,
  probeCodex,
} from "@codeforge/providers-codex";
import type { IdGenerator, Logger } from "@codeforge/shared";
import { bundledCatalog } from "./catalog.ts";
import type { ProcessHost } from "./processes.ts";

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
 * prefix) reach the CLI (05 rule 5).
 */
export function instanceEnvironment(
  kind: string,
  homeDir: string | null,
  base: NodeJS.ProcessEnv,
  allowlist: readonly string[] | null = null,
): Record<string, string | undefined> {
  const cleaned = childEnvironment(base);
  const env = allowlist
    ? Object.fromEntries(Object.entries(cleaned).filter(([key]) => allowed(key, allowlist)))
    : cleaned;
  if (homeDir && (kind === "claude" || kind === "codex")) env[HOME_VARIABLE[kind]] = homeDir;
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
});

/**
 * Claude keeps a conversation as `<config>/projects/<project folder>/<session id>.jsonl`. Session
 * ids are unique, so any project folder will do. A folder that cannot be read rejects: unsure is
 * not gone (05 rule 15).
 */
export async function claudeConversationExists(configDir: string, id: string): Promise<boolean> {
  if (!/^[\w-]+$/.test(id)) return false;
  let projects: string[];
  try {
    projects = await readdir(path.join(configDir, "projects"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  for (const project of projects) {
    if (existsSync(path.join(configDir, "projects", project, `${id}.jsonl`))) return true;
  }
  return false;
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
    accentColor: null,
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
  /** Passive sign-in check; Codex also refreshes its model list from the same probe. */
  checkAuth(id: InstanceId): Promise<void>;
  refreshCatalog(id: InstanceId): Promise<void>;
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
  /** Set once the engine exists (it needs `lookup` first). */
  engine?: Engine;
}

/**
 * Accounts are data (05 instance management): each has its own adapter, built from its kind, its
 * CLI and its home folder, and rebuilt when those change. Nothing mutable is shared between two
 * accounts of one kind.
 */
export function createProviderRegistry(deps: RegistryDeps): ProviderRegistry & {
  attach(engine: Engine): void;
} {
  const { read, logger } = deps;
  const adapters = new Map<InstanceId, { key: string; adapter: ProviderAdapter }>();
  const recorder = createRecorder(deps.recordDir, logger);
  let engine = deps.engine ?? null;

  const submit = (command: Parameters<Engine["submit"]>[1]) => {
    if (!engine) return;
    engine.submit(deps.ids.next("command"), command);
  };

  function codexHost(cli: DetectedCli, instance: InstanceView): CodexHost {
    const { homeDir } = instance;
    const env = instanceEnvironment("codex", homeDir, deps.env, instance.envAllowlist);
    return {
      executablePath: cli.path,
      env,
      clientVersion: deps.appVersion,
      logger: logger.child({ provider: "codex" }),
      killTree: (pid) => deps.processes.killTree(pid),
      spawn: ({ args, cwd, env: childEnv }) => {
        // Codex refuses a CODEX_HOME that does not exist yet.
        if (homeDir) mkdirSync(homeDir, { recursive: true });
        const child = deps.processes.spawn({
          command: cli.path,
          args,
          cwd,
          env: childEnv,
          kind: "codex",
        });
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
        const out: CodexChild = {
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
        child.stdin?.on("error", () => {});
        return out;
      },
    };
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

  function build(instance: InstanceView): ProviderAdapter | null {
    if (instance.kind === "replay") return deps.replay;
    const kind = instance.kind as ProviderKind;
    const cli = cliFor(instance);
    if (!cli?.supported) return null;
    if (kind === "codex") return createCodexAdapter(codexHost(cli, instance));
    return createClaudeAdapter({
      executablePath: cli.path,
      env: instanceEnvironment("claude", instance.homeDir, deps.env, instance.envAllowlist),
      logger: logger.child({ provider: "claude", instance: instance.id }),
      record: recorder,
      readAttachment: async (file) => (await readFile(file)).toString("base64"),
      conversationExists: (id) =>
        claudeConversationExists(instance.homeDir ?? path.join(homedir(), ".claude"), id),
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
        return child as unknown as ReturnType<Parameters<typeof createClaudeAdapter>[0]["spawn"]>;
      },
    });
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
      instance.binaryPath ? (customClis.get(instance.binaryPath)?.path ?? null) : null,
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

  async function claudeAuth(instance: InstanceView, cli: DetectedCli) {
    const env = instanceEnvironment(
      "claude",
      instance.homeDir,
      deps.env,
      instance.envAllowlist,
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
        identity: status.loggedIn
          ? (status.email ?? status.subscriptionType ?? status.authMethod ?? null)
          : null,
      };
    } catch {
      return { authState: "unknown" as const, identity: null };
    }
  }

  const catalogFrom = (
    models: ModelCatalog["models"],
    source: ModelCatalog["source"],
  ): ModelCatalog => ({ models, source, updatedAt: Date.now() });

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

  const registry: ProviderRegistry & { attach(engine: Engine): void } = {
    attach(e) {
      engine = e;
    },
    adapterFor,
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
        const bundled = bundledCatalog("claude");
        if (
          instance.kind === "claude" &&
          (!instance.catalog ||
            (instance.catalog.source === "bundled" &&
              instance.catalog.updatedAt < bundled.updatedAt))
        ) {
          submit({
            type: "instance.catalog",
            payload: { instanceId: instance.id, catalog: bundled },
          });
        }
      }
    },
    async checkAuth(id) {
      const instance = read.instance(id);
      if (!instance || instance.kind === "replay") return;
      const cli = cliFor(instance);
      if (!cli?.supported) return;
      try {
        if (instance.kind === "codex") {
          await codexProbe(instance, cli);
        } else {
          const auth = await claudeAuth(instance, cli);
          submit({ type: "instance.auth", payload: { instanceId: id, ...auth } });
        }
      } catch (error) {
        logger.warn("auth check failed", {
          instanceId: id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
    async refreshCatalog(id) {
      const instance = read.instance(id);
      if (!instance) return;
      if (instance.kind === "claude") {
        submit({
          type: "instance.catalog",
          payload: { instanceId: id, catalog: bundledCatalog("claude") },
        });
        return;
      }
      if (instance.kind === "codex") {
        const cli = cliFor(instance);
        if (cli?.supported) await codexProbe(instance, cli);
      }
    },
    setup(id) {
      const instance = read.instance(id);
      if (!instance || (instance.kind !== "claude" && instance.kind !== "codex")) return null;
      if (instance.homeDir) mkdirSync(instance.homeDir, { recursive: true });
      return {
        command: loginCommand(instance.kind, instance.binaryPath),
        env: instanceEnvironment(instance.kind, instance.homeDir, deps.env, instance.envAllowlist),
      };
    },
  };
  return registry;
}
