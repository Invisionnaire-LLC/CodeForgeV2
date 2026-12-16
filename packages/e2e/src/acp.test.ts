import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { ArtifactList, InstanceId, ProjectId, ThreadId } from "@codeforge/contracts";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

interface StoreApi<T> {
  getState(): T;
  subscribe(listener: (state: T) => void): () => void;
}

function waitFor<T>(store: StoreApi<T>, test: (s: T) => boolean, what: string, ms = 15_000) {
  return new Promise<T>((resolve, reject) => {
    if (test(store.getState())) {
      resolve(store.getState());
      return;
    }
    const timer = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for ${what}`));
    }, ms);
    const off = store.subscribe((s) => {
      if (!test(s)) return;
      clearTimeout(timer);
      off();
      resolve(s);
    });
  });
}

const AGENT = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));

let root: string;
let server: RunningServer;
let client: CodeForgeClient;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-acp-"));
  await mkdir(path.join(root, "data"));
  await mkdir(path.join(root, "project"));
  server = await startServer({
    dataDir: path.join(root, "data"),
    buildKind: "dev",
    host: "127.0.0.1",
    port: 0,
    webDir: null,
    extraOrigins: [],
    clock: systemClock,
    scheduler: systemScheduler,
    logger: noopLogger,
    replay: { startDelayMs: 5, chunkDelayMs: 1 },
    clis: { claude: null, codex: null },
    batchWindowMs: 10,
  });
  client = createClient({
    transport: webSocketTransport(`${server.url.replace("http", "ws")}/ws`),
    getTicket: httpTicketSource(server.url, () => server.localToken),
    appVersion: "e2e",
    frameMs: 1,
  });
  await waitFor(client.connection, (s) => s.status === "live", "live");
});

afterEach(async () => {
  client.close();
  await server.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("generic ACP agents (M8)", () => {
  it("adds a custom agent, reads its advertisement, and runs turns with its permission asks", async () => {
    // A custom agent: the account names the command (Node) and its arguments (the script).
    const added = await client.command("instance.add", {
      kind: "acp:custom",
      label: "Fake agent",
      binaryPath: process.execPath,
      launchArgs: [AGENT],
    });
    expect(added.status).toBe("accepted");
    const instanceId = (added.status === "accepted" ? added.createdIds[0] : "") as InstanceId;
    const shell = await waitFor(
      client.shell,
      (s) => s.instances.some((i) => i.id === instanceId && i.available),
      "agent available",
    );
    expect(shell.instances.find((i) => i.id === instanceId)).toMatchObject({
      detail: "Fake ACP agent 0.1.0",
      cliVersion: "0.1.0",
      launchArgs: [AGENT],
      // From the agent's own advertisement: it can load sessions, takes no images.
      capabilities: {
        resume: true,
        steer: false,
        runtimeModes: [],
        attachments: { images: false, files: true },
      },
    });

    // Its terminal sign-in is typed with its variables in view, never ones that change what runs.
    const setup = (await client.call("instance.startSetup", { instanceId })) as {
      command: string;
      terminal: { id: string } | null;
    };
    // POSIX shells take the variables inline; on Windows they go in the terminal's environment.
    // A path with a space in it (Node under "Program Files") arrives quoted for the shell.
    const quote = process.platform === "win32" ? '"' : "'";
    const word = (text: string) => (/\s/.test(text) ? `${quote}${text}${quote}` : text);
    expect(setup.command).toBe(
      process.platform === "win32"
        ? `${word(process.execPath)} ${word(AGENT)} --login`
        : `FAKE_LOGIN=1 ${word(process.execPath)} ${word(AGENT)} --login`,
    );
    expect(setup.command).not.toContain("PATH");
    if (setup.terminal) await client.call("terminal.kill", { terminalId: setup.terminal.id });

    const project = await client.command("project.create", {
      rootPath: path.join(root, "project"),
    });
    const projectId = (project.status === "accepted" ? project.createdIds[0] : "") as ProjectId;
    const created = await client.command("thread.create", { projectId, instanceId });
    const threadId = (created.status === "accepted" ? created.createdIds[0] : "") as ThreadId;
    const h = client.openThread(threadId);
    await waitFor(h.store, (s) => s.status === "ready", "thread");

    expect((await client.sendMessage(threadId, "hello agent")).status).toBe("accepted");
    let state = await waitFor(
      h.store,
      (s) => Object.values(s.runs).filter((r) => r.status === "completed").length === 1,
      "first run",
    );
    const reply = Object.values(state.items).find((i) => i.kind === "assistant-text");
    expect(reply?.payload.text).toBe("echo (fast): hello agent");

    // Models arrived with the session; choosing one applies from the next turn on.
    await waitFor(
      client.shell,
      (s) => (s.instances.find((i) => i.id === instanceId)?.catalog?.models.length ?? 0) === 2,
      "agent models",
    );
    expect(
      (
        await client.command("thread.setModel", {
          threadId,
          modelSelection: { model: "smart", effort: null },
        })
      ).status,
    ).toBe("accepted");

    expect((await client.sendMessage(threadId, "ask permission please")).status).toBe("accepted");
    state = await waitFor(
      h.store,
      (s) => Object.values(s.asks).some((a) => a.status === "open"),
      "permission ask",
    );
    const ask = Object.values(state.asks).find((a) => a.status === "open");
    expect(ask).toMatchObject({
      kind: "approval",
      prompt: "touch notes.txt",
      detail: { command: "touch notes.txt" },
      options: [
        { id: "allow", label: "Allow once", tone: "approve" },
        { id: "deny", label: "Reject", tone: "deny" },
      ],
    });
    expect(
      (
        await client.command("ask.respond", {
          askId: ask?.id as never,
          answer: { optionId: "allow" },
        })
      ).status,
    ).toBe("accepted");
    state = await waitFor(
      h.store,
      (s) => Object.values(s.runs).filter((r) => r.status === "completed").length === 2,
      "second run",
    );
    const texts = Object.values(state.items)
      .filter((i) => i.kind === "assistant-text")
      .sort((a, b) => a.sequence - b.sequence)
      .map((i) => i.payload.text);
    expect(texts).toEqual(["echo (fast): hello agent", "Allowed."]);
    const command = Object.values(state.items).find((i) => i.kind === "command");
    expect(command).toMatchObject({
      status: "done",
      payload: { command: "touch notes.txt", output: "done" },
    });

    // The model choice reached the agent.
    expect((await client.sendMessage(threadId, "which model")).status).toBe("accepted");
    state = await waitFor(
      h.store,
      (s) => Object.values(s.runs).filter((r) => r.status === "completed").length === 3,
      "third run",
    );
    expect(
      Object.values(state.items).some((i) => i.payload.text === "echo (smart): which model"),
    ).toBe(true);

    // The agent's own modes, with the one it starts in, and a choice passed on by its id.
    expect(
      client.shell.getState().instances.find((i) => i.id === instanceId)?.catalog,
    ).toMatchObject({
      agentModes: [
        { id: "ask", label: "Ask first", description: "Asks before changing anything" },
        { id: "auto", label: "Automatic" },
      ],
      defaultAgentMode: "ask",
    });
    expect(
      (
        await client.command("thread.setModel", {
          threadId,
          modelSelection: { model: "smart", effort: null, agentMode: "auto" },
        })
      ).status,
    ).toBe("accepted");
    expect((await client.sendMessage(threadId, "which mode")).status).toBe("accepted");
    state = await waitFor(
      h.store,
      (s) => Object.values(s.runs).filter((r) => r.status === "completed").length === 4,
      "fourth run",
    );
    expect(Object.values(state.items).some((i) => i.payload.text === "mode: auto")).toBe(true);

    // The agent shows a page with CodeForge's own tool: it becomes an item in the thread, and
    // the client loads it from a signed address, served sandboxed (decision 238).
    expect((await client.sendMessage(threadId, "show a page")).status).toBe("accepted");
    state = await waitFor(
      h.store,
      (s) => Object.values(s.runs).filter((r) => r.status === "completed").length === 5,
      "fifth run",
    );
    const said = Object.values(state.items).map((i) => i.payload.text);
    // One message: the page's answer, then the module's (decision 319).
    expect(
      said.find((text) => String(text).startsWith("The page is shown in the thread.")),
    ).toMatch(
      / Saved module mod_\S+\. It is in the board's module list\. Its act, write, run powers are off until the user switches them on/,
    );
    const page = Object.values(state.items).find((i) => i.kind === "page");
    expect(page).toMatchObject({ status: "done", payload: { title: "Sales by month" } });
    const { url } = (await client.call("page.url", { page: page?.payload.page })) as {
      url: string;
    };
    const served = await fetch(`${server.url}${url}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(await served.text()).toContain("<h2>Sales by month</h2>");
    expect((await fetch(`${server.url}${url.split("?")[0]}`)).status).toBe(404);
    // Every client hears of the module it saved (decision 319).
    const withModule = await waitFor(client.shell, (s) => s.modules.length > 0, "module saved");
    expect(withModule.modules[0]).toMatchObject({
      name: "Thread notes",
      icon: "notes",
      reads: ["thread"],
    });

    // An artifact is made, then saved again: one artifact with two versions, each of which the
    // client can read, and no other thread can (decision 360).
    for (const done of [6, 7]) {
      expect((await client.sendMessage(threadId, "make a document")).status).toBe("accepted");
      await waitFor(
        h.store,
        (s) => Object.values(s.runs).filter((r) => r.status === "completed").length === done,
        `run ${done}`,
      );
    }
    const { artifacts } = (await client.call("artifact.list", { threadId })) as ArtifactList;
    expect(artifacts).toMatchObject([
      { title: "Opening proposal", format: "markdown", versions: [{ version: 1 }, { version: 2 }] },
    ]);
    const read = (version: number, from = threadId) =>
      client.call("artifact.read", { threadId: from, artifact: artifacts[0]?.id, version });
    expect(await read(1)).toMatchObject({ text: expect.stringContaining("# Corner Coffee") });
    expect(await read(2)).toMatchObject({ text: expect.stringContaining("# Harbour Coffee") });
    await expect(read(3)).rejects.toThrow();
    const second = await client.command("thread.create", { projectId, instanceId });
    const otherId = (second.status === "accepted" ? second.createdIds[0] : "") as ThreadId;
    await expect(read(1, otherId)).rejects.toThrow();
    h.release();
  });

  it("an agent that is not installed is unavailable, with how to install it", async () => {
    const added = await client.command("instance.add", {
      kind: "acp:gemini",
      label: "Gemini",
      binaryPath: path.join(root, "no-such-gemini"),
    });
    const instanceId = (added.status === "accepted" ? added.createdIds[0] : "") as InstanceId;
    const shell = await waitFor(
      client.shell,
      (s) => s.instances.some((i) => i.id === instanceId && i.detail !== "Checking…"),
      "agent checked",
    );
    expect(shell.instances.find((i) => i.id === instanceId)).toMatchObject({
      available: false,
      detail: expect.stringContaining("npm install -g @google/gemini-cli"),
    });
    // Unknown agents and custom agents without a command are refused.
    expect(await client.command("instance.add", { kind: "acp:nope", label: "x" })).toMatchObject({
      status: "rejected",
      error: { code: "kind_unknown" },
    });
    expect(await client.command("instance.add", { kind: "acp:custom", label: "x" })).toMatchObject({
      status: "rejected",
      error: { code: "kind_unknown" },
    });
  });
});
