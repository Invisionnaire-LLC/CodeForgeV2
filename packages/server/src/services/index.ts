import { homedir } from "node:os";
import {
  type AccountEnvironment,
  type ArtifactList,
  ArtifactListParams,
  ArtifactReadParams,
  type ArtifactText,
  AttachmentUrlsParams,
  CheckpointPreviewParams,
  type CommandPayload,
  CreatePairingParams,
  commandRunText,
  DeviceIdParams,
  FILE_WRITE_LIMIT,
  FilesImageParams,
  type FilesImageResult,
  FilesListParams,
  FilesReadParams,
  FilesSearchParams,
  FilesWriteParams,
  FoldersBrowseParams,
  GitApproveHooksParams,
  GitCommitParams,
  GitCreateBranchParams,
  GitDiffFileParams,
  GitDiffParams,
  type GitHostKind,
  GitPullRequestParams,
  GitSwitchBranchParams,
  HistoryPageParams,
  hasPower,
  type ImageUrls,
  ImageUrlsParams,
  type InstanceId,
  InstanceParams,
  InstanceSetEnvironmentParams,
  type InstanceSetup,
  InstanceSetupParams,
  McpIconsParams,
  MODULE_DATA_LIMIT,
  ModuleDataGetParams,
  ModuleDataSetParams,
  type NetworkInfo,
  OpenInEditorParams,
  PageUrlParams,
  type PageUrlResult,
  PairingIdParams,
  type PairingOffer,
  ProjectActionImportParams,
  ProjectActionRunParams,
  ProjectParams,
  ProposeHomeParams,
  RegenerateTitleParams,
  RuntimeMode,
  type ServiceMethod,
  SetScopesParams,
  SettingsSetParams,
  type SkillsListResult,
  SuggestCommitMessageParams,
  serviceScopes,
  TerminalExecParams,
  TerminalIdParams,
  TerminalInputParams,
  TerminalOpenParams,
  TerminalRenameParams,
  TerminalResizeParams,
  TerminalRunParams,
  type ThemesConnection,
  type ThreadId,
  ThreadParams,
  TodoAddParams,
  TodoReadParams,
  TodoSetDoneParams,
  UsageSummaryParams,
  type WhoAmI,
} from "@codeforge/contracts";
import {
  type Engine,
  effectiveMode,
  type InstanceLookup,
  type ProviderAdapter,
  type WorkspacePort,
} from "@codeforge/core";
import type { IdGenerator, Logger } from "@codeforge/shared";
import { z } from "zod/mini";
import { type AccountEnv, AccountEnvError } from "../accountEnv.ts";
import { type ActionRunner, readFileCommands } from "../actions.ts";
import type { AgentImages } from "../agentImages.ts";
import { artifactsOf } from "../artifacts.ts";
import type { Attachments } from "../attachments.ts";
import { type Auth, AuthError, type DeviceContext, withinCeiling } from "../auth/auth.ts";
import type { Store } from "../db/store.ts";
import { linkAction } from "../fileLinks.ts";
import { GatewayModelsError } from "../gatewayModels.ts";
import { iconSource, type McpIcons } from "../mcp/icons.ts";
import type { Pages } from "../pages.ts";
import { type ProviderRegistry, proposeHome } from "../providers.ts";
import type { RemoteAccessHelpers } from "../remoteAccess.ts";
import type { ReplyImages } from "../replyImages.ts";
import type { Settings } from "../settings.ts";
import { git } from "../workspace/git.ts";
import { PathError, resolveInside } from "../workspace/paths.ts";
import { ServiceError } from "./errors.ts";
import {
  listDirectory,
  readTextFile,
  searchContent,
  searchNames,
  writeFileInside,
} from "./files.ts";
import { browseFolders } from "./folders.ts";
import type { HostCli } from "./gitHosts.ts";
import { createGitService, placeOf } from "./gitService.ts";
import { cleanTerminalOutput } from "./terminalOutput.ts";
import type { TerminalManager } from "./terminals.ts";
import { regenerateTitle } from "./titles.ts";
import { addTodo, readTodo, setTodoDone, todoFiles } from "./todo.ts";
import { readUsage, type UsageSources } from "./usage.ts";

export interface ServicesDeps {
  /** Other apps' way in to themes: the folder and the MCP server (decision 369). */
  themes?: {
    describe(): Promise<ThemesConnection>;
    connect(): Promise<ThemesConnection>;
  };
  store: Store;
  engine: Engine;
  ids: IdGenerator;
  instances: InstanceLookup;
  workspace: WorkspacePort;
  terminals: TerminalManager;
  noHooksDir: string;
  now(): number;
  /** How to run each Git host's CLI (tests run stand-in scripts). */
  hostClis?: Partial<Record<GitHostKind, HostCli>>;
  /** Accounts: sign-in checks, catalogs, setup environments. */
  providers?: Pick<ProviderRegistry, "checkAuth" | "refreshCatalog" | "setup">;
  /** Variables set on accounts for their CLIs (decision 292). */
  accountEnv?: AccountEnv;
  /** Devices and pairing (08). */
  auth?: Auth;
  /** Where other devices can reach this server. */
  network?: () => NetworkInfo;
  /** Tunnels to this server: Tailscale Serve and SSH (M8). */
  remote?: RemoteAccessHelpers;
  attachments?: Pick<Attachments, "signedUrl">;
  /** Copies of the images agents looked at, made or got from a tool (decision 329). */
  agentImages?: Pick<AgentImages, "signedUrl" | "keptFrom">;
  /** Images a reply names, shown from the thread's folder (decision 237). */
  replyImages?: Pick<ReplyImages, "link">;
  /** Pages agents show in a thread (decision 238). */
  pages?: Pick<Pages, "signedUrl" | "read">;
  settings?: Settings;
  /** Runs project actions in the thread's terminals (07). */
  actions?: ActionRunner;
  /** Opens a file in the editor on this machine; rejects `editor_not_found` when there is none. */
  openEditor?: (file: string, line: number | undefined) => Promise<void>;
  /** Opens a document in its usual app, or shows a file in the file manager, on this machine. */
  openOnDesktop?: (how: "open" | "show", file: string) => Promise<void>;
  /** The account's adapter, for one-shot calls (05 rule 20). */
  adapterFor?: (instanceId: InstanceId) => ProviderAdapter | null;
  /**
   * Logos for the MCP module, fetched from the servers' sites (decision 327), and the hosts of a
   * thread's local servers that run elsewhere. Left out, no logo is fetched.
   */
  mcpIcons?: Pick<McpIcons, "get"> & { hosts(threadId: ThreadId): Record<string, string> };
  /** This machine's skills, as the message box lists them (decision 361). */
  skills?: () => SkillsListResult["skills"];
  /** The CLIs' session histories and model prices, for the Usage window (decision 229). */
  usage?: UsageSources;
  logger?: Logger;
}

export interface Services {
  call(method: string, params: unknown, device?: DeviceContext): Promise<unknown>;
  /** Server-side checks with I/O before a command reaches the engine (deciders do no I/O). */
  preflight(command: { type: string; payload: unknown }): Promise<ServiceError | null>;
  terminals: TerminalManager;
}

const parse = <S extends z.core.$ZodType>(schema: S, params: unknown): z.infer<S> => {
  const result = z.safeParse(schema, params);
  if (!result.success) throw new ServiceError("validation_failed", "Bad parameters.");
  return result.data;
};

export function createServices(deps: ServicesDeps): Services {
  const { store } = deps;
  const gitService = createGitService({
    ...deps,
    commitMessageGeneration: () => deps.settings?.get().commitMessageGeneration ?? true,
  });

  const needDevice = (device: DeviceContext | undefined): DeviceContext => {
    if (!device) throw new ServiceError("unauthenticated", "Sign in first.");
    return device;
  };
  const needAuth = (): Auth => {
    if (!deps.auth) throw new ServiceError("not_found", "Devices are not managed here.");
    return deps.auth;
  };
  const needActions = (): ActionRunner => {
    if (!deps.actions)
      throw new ServiceError("not_found", "Project actions are not available here.");
    return deps.actions;
  };
  const needSettings = (): Settings => {
    if (!deps.settings) throw new ServiceError("not_found", "Settings are not stored here.");
    return deps.settings;
  };
  const network = (): NetworkInfo => deps.network?.() ?? { lan: false, addresses: [], tls: false };

  const handlers: Record<
    ServiceMethod,
    (params: unknown, device?: DeviceContext) => Promise<unknown> | unknown
  > = {
    "auth.whoami": (_p, d): WhoAmI => {
      const device = needDevice(d);
      return {
        deviceId: device.deviceId,
        label: device.label,
        kind: device.kind,
        scopes: [...device.scopes],
        modeCeiling: device.modeCeiling,
      };
    },
    "device.list": (_p, d) => needAuth().list(needDevice(d).deviceId),
    "device.createPairing": async (p, d): Promise<PairingOffer> => {
      const { label, scopes, modeCeiling, ttlSeconds } = parse(CreatePairingParams, p);
      const offer = needAuth().createPairing({
        by: needDevice(d),
        label,
        scopes,
        modeCeiling,
        ttlSeconds,
      });
      const net = network();
      // A tailnet address from Tailscale Serve comes first: it has HTTPS and works anywhere.
      const serve = (await deps.remote?.serveUrl().catch(() => null)) ?? null;
      // The code goes in the fragment: browsers never send it to a server or into logs (08).
      const fragment = `#code=${encodeURIComponent(offer.code)}`;
      return {
        ...offer,
        urls: [...(serve ? [serve] : []), ...net.addresses].map(
          (base) => `${base}/pair${fragment}`,
        ),
        loopbackOnly: !net.lan && !serve,
      };
    },
    "device.cancelPairing": (p) => {
      needAuth().cancelPairing(parse(PairingIdParams, p).pairingId);
      return null;
    },
    "device.setScopes": (p, d) => {
      const { deviceId, scopes, modeCeiling } = parse(SetScopesParams, p);
      needAuth().setScopes(needDevice(d), deviceId, scopes, modeCeiling);
      return null;
    },
    "device.revoke": (p, d) => {
      needAuth().revoke(needDevice(d), parse(DeviceIdParams, p).deviceId);
      return null;
    },
    "server.network": () => network(),
    "themes.connection": () => {
      if (!deps.themes) throw new ServiceError("not_found", "Themes are not shared here.");
      return deps.themes.describe();
    },
    "themes.connectClaudeDesktop": async () => {
      if (!deps.themes) throw new ServiceError("not_found", "Themes are not shared here.");
      try {
        return await deps.themes.connect();
      } catch (error) {
        throw new ServiceError(
          "validation_failed",
          error instanceof Error ? error.message : String(error),
        );
      }
    },
    "folders.browse": (p) => {
      const { path, showHidden } = parse(FoldersBrowseParams, p);
      return browseFolders(path, showHidden);
    },
    "server.remoteAccess": () => {
      if (!deps.remote) throw new ServiceError("not_found", "Remote access is not managed here.");
      return deps.remote.describe();
    },
    "attachment.urls": (p) => {
      const { ids } = parse(AttachmentUrlsParams, p);
      const urls: Record<string, string> = {};
      for (const id of ids) {
        const url = deps.attachments?.signedUrl(id);
        if (url) urls[id] = url;
      }
      return { urls };
    },
    "image.urls": (p): ImageUrls => {
      const { images } = parse(ImageUrlsParams, p);
      const urls: Record<string, string> = {};
      for (const image of images) {
        const url = deps.agentImages?.signedUrl(image);
        if (url) urls[image] = url;
      }
      return { urls };
    },
    "usage.summary": (p) =>
      readUsage(
        {
          instances: () => store.read.instances(),
          usageRows: store.usageRows,
          usageRuns: store.usageRuns,
        },
        deps.usage,
        { now: deps.now(), ...parse(UsageSummaryParams, p) },
      ),
    "history.page": (p) => {
      const { threadId, beforeOrdinal, limit } = parse(HistoryPageParams, p);
      return store.historyPage(threadId, beforeOrdinal, limit);
    },
    "files.list": (p) => {
      const { threadId, dir } = parse(FilesListParams, p);
      return listDirectory(placeOf(store, threadId).cwd, dir);
    },
    "files.read": (p) => {
      const { threadId, path, maxBytes } = parse(FilesReadParams, p);
      return readTextFile(placeOf(store, threadId).cwd, path, maxBytes);
    },
    "files.write": (p) => {
      const { threadId, path, text, base64 } = parse(FilesWriteParams, p);
      if ((text === undefined) === (base64 === undefined)) {
        throw new ServiceError(
          "validation_failed",
          "Give the file as text or as base64, not both.",
        );
      }
      const bytes = text === undefined ? Buffer.from(base64 ?? "", "base64") : Buffer.from(text);
      if (bytes.length > FILE_WRITE_LIMIT) {
        throw new ServiceError(
          "file_too_large",
          `A module writes at most ${FILE_WRITE_LIMIT} bytes.`,
        );
      }
      return writeFileInside(placeOf(store, threadId).cwd, path, bytes);
    },
    "files.image": async (p): Promise<FilesImageResult> => {
      const { threadId, path } = parse(FilesImageParams, p);
      if (!deps.replyImages) throw new ServiceError("not_found", "Images are not served here.");
      // A missing or deleted thread is refused here, before any copy is looked for.
      const { cwd } = placeOf(store, threadId);
      try {
        return { url: await deps.replyImages.link(cwd, path) };
      } catch (error) {
        const code = error instanceof PathError ? error.code : null;
        if (code !== "path_not_found" && code !== "path_outside_project") throw error;
        // Elsewhere or gone, but this thread's agent looked at it or made it: the copy kept then
        // stands in (decision 329). The file itself is still not read.
        const kept = deps.agentImages?.keptFrom(threadId, path);
        const url = kept ? deps.agentImages?.signedUrl(kept) : null;
        if (!url) throw error;
        return { url };
      }
    },
    "module.data.get": (p) => {
      const { moduleId } = parse(ModuleDataGetParams, p);
      if (!store.read.customModule(moduleId))
        throw new ServiceError("not_found", "No such module.");
      return { data: store.moduleData(moduleId) };
    },
    "module.data.set": (p) => {
      const { moduleId, key, value } = parse(ModuleDataSetParams, p);
      if (!store.read.customModule(moduleId))
        throw new ServiceError("not_found", "No such module.");
      // A Map, so a key such as "__proto__" counts like any other.
      const data = new Map(Object.entries(store.moduleData(moduleId)));
      if (value === null) data.delete(key);
      else data.set(key, value);
      let bytes = 0;
      for (const [k, v] of data) bytes += Buffer.byteLength(k) + Buffer.byteLength(v);
      if (bytes > MODULE_DATA_LIMIT) {
        throw new ServiceError(
          "validation_failed",
          `A module keeps at most ${MODULE_DATA_LIMIT} bytes of data; this would make ${bytes}.`,
        );
      }
      store.setModuleData(moduleId, key, value);
      return { ok: true };
    },
    "page.url": (p): PageUrlResult => {
      const { page, moduleId } = parse(PageUrlParams, p);
      // A custom module's page reaches the network while the module may (decision 323).
      const module = moduleId ? store.read.customModule(moduleId) : null;
      const network = module?.page === page && hasPower(module, "network");
      const url = deps.pages?.signedUrl(page, { network });
      if (!url) throw new ServiceError("not_found", "That page is no longer kept.");
      return { url };
    },
    "artifact.list": (p): ArtifactList => {
      const { threadId } = parse(ArtifactListParams, p);
      return { artifacts: artifactsOf(store.artifactItems(threadId)) };
    },
    "artifact.read": async (p): Promise<ArtifactText> => {
      const { threadId, artifact, version } = parse(ArtifactReadParams, p);
      const page = artifactsOf(store.artifactItems(threadId))
        .find((a) => a.id === artifact)
        ?.versions.find((v) => v.version === version)?.page;
      const text = page ? await deps.pages?.read(page) : null;
      if (typeof text !== "string") throw new ServiceError("not_found", "That is no longer kept.");
      return { text };
    },
    "projectAction.run": (p) => {
      const { threadId, actionId } = parse(ProjectActionRunParams, p);
      return needActions().run(threadId, actionId);
    },
    "projectAction.stop": (p) => {
      const { threadId, actionId } = parse(ProjectActionRunParams, p);
      needActions().stop(threadId, actionId);
      return { stopped: true };
    },
    "projectAction.status": (p) => needActions().status(parse(ThreadParams, p).threadId),
    "projectAction.fileCommands": (p) => {
      const project = store.read.project(parse(ProjectParams, p).projectId);
      if (!project) throw new ServiceError("not_found", "No such project.");
      return readFileCommands(project.rootPath);
    },
    "projectAction.import": async (p) => {
      // Copies a `codeforge.json` command into a project action (14, projectAction.import).
      const { projectId, name } = parse(ProjectActionImportParams, p);
      const project = store.read.project(projectId);
      if (!project) throw new ServiceError("not_found", "No such project.");
      const found = (await readFileCommands(project.rootPath)).commands.find(
        (c) => c.name === name,
      );
      if (!found) throw new ServiceError("not_found", "codeforge.json has no such command.");
      const result = deps.engine.submit(deps.ids.next("command"), {
        type: "projectAction.create",
        payload: {
          projectId,
          label: found.name,
          command: found.command,
          icon: (found.icon ?? "play") as "play",
          runOnWorktreeCreate: false,
          runOnSettle: false,
          stopOnSettle: false,
          background: false,
          previewUrl: null,
          openPreviewOnRun: false,
        },
      });
      if (result.status !== "accepted") {
        throw new ServiceError(result.error.code, result.error.message);
      }
      return { actionId: result.createdIds[0] };
    },
    "files.openInEditor": async (p) => {
      const { threadId, path, line } = parse(OpenInEditorParams, p);
      if (!deps.openEditor) throw new ServiceError("editor_not_found", "No editor is set up here.");
      const file = await resolveInside(placeOf(store, threadId).cwd, path);
      await deps.openEditor(file, line);
      return { opened: true };
    },
    // A file a reply or a terminal names, wherever it is (decision 359).
    "files.openLink": async (p) => {
      const { threadId, path, line } = parse(OpenInEditorParams, p);
      const { how, file } = await linkAction(placeOf(store, threadId).cwd, path);
      if (how === "edit") {
        if (!deps.openEditor)
          throw new ServiceError("editor_not_found", "No editor is set up here.");
        await deps.openEditor(file, line);
      } else {
        if (!deps.openOnDesktop) throw new ServiceError("open_failed", "Nothing opens files here.");
        await deps.openOnDesktop(how, file);
      }
      return { opened: true };
    },
    "files.search": (p) => {
      const { threadId, query, mode, limit } = parse(FilesSearchParams, p);
      const { cwd } = placeOf(store, threadId);
      return mode === "name" ? searchNames(cwd, query, limit) : searchContent(cwd, query, limit);
    },
    "skills.list": (): SkillsListResult => ({ skills: deps.skills?.() ?? [] }),
    // The project's MCP calls, by tool name (decision 276).
    "mcp.usage": (p) => {
      const thread = store.read.thread(parse(ThreadParams, p).threadId);
      if (!thread) throw new ServiceError("not_found", "No such thread.");
      return { calls: store.mcpCalls(thread.projectId, deps.now()) };
    },
    // Logos for the servers a thread's MCP module lists (decision 327).
    "mcp.icons": async (p) => {
      const { threadId, names } = parse(McpIconsParams, p);
      if (!store.read.thread(threadId)) throw new ServiceError("not_found", "No such thread.");
      if (!deps.mcpIcons) return { icons: {} };
      const hosts = deps.mcpIcons.hosts(threadId);
      const sources = new Map<string, string>();
      for (const name of names) {
        const source = iconSource(name, hosts[name]);
        if (source) sources.set(name, source);
      }
      const got = await deps.mcpIcons.get([...sources.values()]);
      const icons: Record<string, string> = {};
      for (const [name, source] of sources) {
        const data = got.get(source);
        if (data) icons[name] = data;
      }
      return { icons };
    },
    "todo.read": (p) => {
      const { threadId, file } = parse(TodoReadParams, p);
      return readTodo(placeOf(store, threadId).cwd, file);
    },
    "todo.files": (p) => todoFiles(placeOf(store, parse(ThreadParams, p).threadId).cwd),
    "todo.add": (p) => {
      const { threadId, file, text, section } = parse(TodoAddParams, p);
      return addTodo(placeOf(store, threadId).cwd, text, section, file);
    },
    "todo.setDone": (p) => {
      const { threadId, file, line, raw, done } = parse(TodoSetDoneParams, p);
      return setTodoDone(placeOf(store, threadId).cwd, line, raw, done, file);
    },
    "git.status": (p) => gitService.status(parse(ThreadParams, p).threadId),
    "git.diff": (p) => {
      const { threadId, target } = parse(GitDiffParams, p);
      return gitService.diff(threadId, target);
    },
    "git.diffFile": (p) => {
      const { threadId, target, path } = parse(GitDiffFileParams, p);
      return gitService.patch(threadId, target, path);
    },
    "checkpoint.preview": (p) => gitService.preview(parse(CheckpointPreviewParams, p)),
    "thread.regenerateTitle": (p) =>
      regenerateTitle(deps, parse(RegenerateTitleParams, p).threadId),
    "git.suggestCommitMessage": (p) =>
      gitService.suggestCommitMessage(parse(SuggestCommitMessageParams, p).threadId),
    "settings.get": () => needSettings().get(),
    "settings.set": (p, d) => {
      const { values } = parse(SettingsSetParams, p);
      // The default mode is a mode every new thread starts in: no higher than this device may
      // use itself (decision 246).
      const mode = RuntimeMode.safeParse(values.newThreadRuntimeMode);
      if (d && mode.success && !withinCeiling(mode.data, d.modeCeiling)) {
        throw new ServiceError("ceiling_exceeded", "This device can't make that mode the default.");
      }
      return needSettings().set(values);
    },
    "git.commit": (p) => {
      const { threadId, message } = parse(GitCommitParams, p);
      return gitService.commit(threadId, message);
    },
    "git.push": (p) => gitService.push(parse(ThreadParams, p).threadId),
    "git.branches": (p) => gitService.branches(parse(ThreadParams, p).threadId),
    "git.switchBranch": (p) => {
      const { threadId, branch } = parse(GitSwitchBranchParams, p);
      return gitService.switchBranch(threadId, branch);
    },
    "git.createBranch": (p) => {
      const { threadId, name } = parse(GitCreateBranchParams, p);
      return gitService.createBranch(threadId, name);
    },
    "git.fetch": (p) => gitService.fetch(parse(ThreadParams, p).threadId),
    "git.createPullRequest": (p) => gitService.createPullRequest(parse(GitPullRequestParams, p)),
    "git.pullRequestStatus": (p) => gitService.pullRequestStatus(parse(ThreadParams, p).threadId),
    "git.hooks": (p) => gitService.hooks(parse(ThreadParams, p).threadId),
    "git.approveHooks": (p) => {
      const { threadId, digest } = parse(GitApproveHooksParams, p);
      return gitService.approveHooks(threadId, digest);
    },
    "terminal.open": (p) => {
      const { threadId, cols, rows, title } = parse(TerminalOpenParams, p);
      const { thread, cwd } = placeOf(store, threadId);
      return deps.terminals.open({
        threadId,
        cwd,
        cols,
        rows,
        title,
        account: store.read.instance(thread.instanceId),
      });
    },
    "terminal.exec": (p) => {
      const { threadId, command, timeoutMs } = parse(TerminalExecParams, p);
      const { thread, cwd } = placeOf(store, threadId);
      return deps.terminals.exec({
        cwd,
        command,
        timeoutMs,
        account: store.read.instance(thread.instanceId),
      });
    },
    "terminal.run": (p, d) => {
      const { threadId, command, cols, rows } = parse(TerminalRunParams, p);
      const { thread, cwd } = placeOf(store, threadId);
      const account = store.read.instance(thread.instanceId);
      // Its output goes to the agent as this device's message: the same checks as sending one.
      if (d && !d.scopes.includes("run")) {
        throw new ServiceError("permission_denied", "This device can't send messages.");
      }
      if (d && !withinCeiling(effectiveMode(thread, account), d.modeCeiling)) {
        throw new ServiceError(
          "ceiling_exceeded",
          "This device can't act on threads in this mode.",
        );
      }
      return deps.terminals.open({
        threadId,
        cwd,
        cols,
        rows,
        title: command.length <= 40 ? command : `${command.slice(0, 39)}…`,
        account,
        run: command,
        onExit: (exitCode, end) => {
          // A terminal the user closed first, or the server stopping, sends nothing.
          if (end.killed || !store.read.thread(threadId)) return;
          const output = cleanTerminalOutput(end.output);
          const result = deps.engine.submit(deps.ids.next("command"), {
            type: "run.send",
            payload: {
              threadId,
              text: commandRunText({ command, exitCode, output }),
              attachmentIds: [],
            },
          });
          if (result.status !== "accepted") {
            deps.logger?.warn("a run command's output was not sent", {
              threadId,
              error: result.error,
            });
          }
        },
      });
    },
    "terminal.input": (p) => {
      const { terminalId, data } = parse(TerminalInputParams, p);
      deps.terminals.input(terminalId, data);
      return null;
    },
    "terminal.resize": (p) => {
      const { terminalId, cols, rows } = parse(TerminalResizeParams, p);
      deps.terminals.resize(terminalId, cols, rows);
      return null;
    },
    "terminal.rename": (p) => {
      const { terminalId, title } = parse(TerminalRenameParams, p);
      return deps.terminals.rename(terminalId, title);
    },
    "terminal.kill": (p) => {
      deps.terminals.kill(parse(TerminalIdParams, p).terminalId);
      return null;
    },
    "terminal.list": (p) => ({ terminals: deps.terminals.list(parse(ThreadParams, p).threadId) }),
    "instance.startSetup": (p): InstanceSetup => {
      const { instanceId, cols, rows } = parse(InstanceSetupParams, p);
      const setup = deps.providers?.setup(instanceId);
      if (!setup) throw new ServiceError("not_found", "That account has no sign-in command.");
      const env = Object.fromEntries(
        Object.entries(setup.env).filter(
          (e): e is [string, string] =>
            e[1] !== undefined && /^(CLAUDE_CONFIG_DIR|CODEX_HOME)$/.test(e[0]),
        ),
      );
      try {
        // In the server's home, not a project; the command is typed, never run for the user (05).
        const terminal = deps.terminals.open({
          threadId: null,
          cwd: homedir(),
          cols,
          rows,
          title: "Sign in",
          env: setup.env,
          typed: setup.command,
          onExit: () => void deps.providers?.checkAuth(instanceId as InstanceId),
        });
        return { terminal, command: setup.command, env };
      } catch {
        return { terminal: null, command: setup.command, env };
      }
    },
    "instance.checkAuth": async (p) => {
      const { instanceId } = parse(InstanceParams, p);
      await deps.providers?.checkAuth(instanceId);
      return store.read.instance(instanceId);
    },
    "instance.refreshCatalog": async (p) => {
      const { instanceId } = parse(InstanceParams, p);
      try {
        await deps.providers?.refreshCatalog(instanceId);
      } catch (e) {
        // A gateway that did not list its models (decision 293).
        if (e instanceof GatewayModelsError) throw new ServiceError(e.code, e.message);
        throw e;
      }
      return store.read.instance(instanceId)?.catalog ?? null;
    },
    "instance.environment": (p): AccountEnvironment => {
      const { instanceId } = parse(InstanceParams, p);
      if (!store.read.instance(instanceId)) throw new ServiceError("not_found", "No such account.");
      return { entries: deps.accountEnv?.view(instanceId) ?? [] };
    },
    "instance.setEnvironment": (p): AccountEnvironment => {
      const { instanceId, entries } = parse(InstanceSetEnvironmentParams, p);
      const instance = store.read.instance(instanceId);
      if (!instance || instance.kind === "replay") {
        throw new ServiceError("not_found", "No such account.");
      }
      if (!deps.accountEnv) throw new ServiceError("not_found", "Accounts take no variables here.");
      try {
        deps.accountEnv.set(instanceId, entries);
      } catch (error) {
        if (error instanceof AccountEnvError) {
          throw new ServiceError("validation_failed", error.message);
        }
        throw error;
      }
      // A token or address changes what the CLI signs in as; new sessions get the values.
      void deps.providers?.checkAuth(instanceId);
      return { entries: deps.accountEnv.view(instanceId) };
    },
    "instance.proposeHome": (p) => {
      const { kind, label } = parse(ProposeHomeParams, p);
      const taken = store.read
        .instances()
        .map((i) => i.homeDir)
        .filter((h): h is string => h !== null);
      return { homeDir: proposeHome(kind, label, taken) };
    },
  };

  return {
    terminals: deps.terminals,
    async call(method, params, device) {
      if (!(method in serviceScopes)) throw new ServiceError("not_found", "Unknown method.");
      try {
        return await handlers[method as ServiceMethod](params, device);
      } catch (error) {
        if (error instanceof ServiceError) throw error;
        if (error instanceof AuthError) throw new ServiceError(error.code, error.message);
        if (error instanceof PathError) throw new ServiceError(error.code, error.message);
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT")
          throw new ServiceError("path_not_found", "That path does not exist.");
        if (code === "ENOTDIR") {
          throw new ServiceError("path_not_directory", "That path is not a folder.");
        }
        throw error;
      }
    },
    async preflight(command) {
      if (command.type !== "thread.delete") return null;
      const payload = command.payload as CommandPayload<"thread.delete">;
      const thread = store.read.thread(payload.threadId);
      if (!payload.removeWorktree || payload.force || !thread?.worktree?.path) return null;
      // Removing a worktree with changes needs an explicit force; the rejection lists them (S34).
      const status = await gitService.status(thread.id).catch(() => null);
      if (!status?.repo || status.staged + status.unstaged + status.untracked === 0) return null;
      const changed = await git(["status", "--porcelain", "-z"], {
        cwd: thread.worktree.path,
        readOnly: true,
      }).catch(() => null);
      const files = (changed?.stdout ?? "")
        .split("\0")
        .filter(Boolean)
        .map((line) => line.slice(3));
      return new ServiceError(
        "dirty_worktree",
        "The worktree has uncommitted changes. Remove it anyway?",
        { files },
      );
    },
  };
}
