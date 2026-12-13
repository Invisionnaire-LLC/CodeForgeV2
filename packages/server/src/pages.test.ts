import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, utimes } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runInNewContext } from "node:vm";
import { createFakeClock } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPages, PAGE_LIMIT, pageDocument } from "./pages.ts";

const DAY = 24 * 60 * 60_000;
const HTML = "<!doctype html><title>Chart</title><h1>Sales</h1><script>draw()</script>";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "codeforge-pages-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE items (kind TEXT NOT NULL, payload TEXT NOT NULL)");
  db.exec("CREATE TABLE custom_modules (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
  // The sweep compares file times with the clock, so this one starts at the real time.
  const clock = createFakeClock(Date.now());
  return { db, clock, pages: createPages({ db, dataDir: dir, clock }) };
}

/** Fetches a page address through a real HTTP server, as the client's frame does. */
async function fetchPage(pages: ReturnType<typeof setup>["pages"], address: string) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const id = url.pathname.split("/").pop() ?? "";
    void pages.serve(id, url.searchParams, res).then((served) => {
      if (!served) res.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}${address}`);
    return { status: response.status, headers: response.headers, body: await response.text() };
  } finally {
    server.close();
  }
}

describe("pages an agent shows in a thread (decision 238)", () => {
  it("stores a page once by its content", async () => {
    const { pages } = setup();
    const first = await pages.save(HTML);
    const again = await pages.save(HTML);
    expect(first.page).toMatch(/^[0-9a-f]{64}$/);
    expect(again).toEqual(first);
    expect(first.bytes).toBe(Buffer.byteLength(HTML));
    expect(await readdir(path.join(dir, "pages"))).toEqual([`${first.page}.html`]);
    expect((await pages.save(`${HTML}<p>more</p>`)).page).not.toBe(first.page);
  });

  it("refuses an empty page and one over the limit", async () => {
    const { pages } = setup();
    await expect(pages.save("   ")).rejects.toThrow(/empty/i);
    await expect(pages.save("x".repeat(PAGE_LIMIT + 1))).rejects.toThrow(/too large/i);
    expect(existsSync(path.join(dir, "pages"))).toBe(false);
  });

  it("serves a stored page through a signed address that expires", async () => {
    const { pages, clock } = setup();
    const { page } = await pages.save(HTML);
    expect(pages.signedUrl("0".repeat(64))).toBeNull();
    const address = pages.signedUrl(page);
    expect(address).toMatch(new RegExp(`^/api/pages/${page}\\?exp=\\d+&sig=[\\w-]+$`));
    const served = await fetchPage(pages, address ?? "");
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(served.body).toBe(pageDocument(HTML));
    expect((await fetchPage(pages, `${address}x`)).status).toBe(404);
    expect((await fetchPage(pages, `/api/pages/${page}`)).status).toBe(404);
    clock.advance(11 * 60_000);
    expect((await fetchPage(pages, address ?? "")).status).toBe(404);
  });

  it("serves a page that can run its own script and nothing of the app's", async () => {
    const { pages } = setup();
    const { page } = await pages.save(HTML);
    const policy =
      (await fetchPage(pages, pages.signedUrl(page) ?? "")).headers.get(
        "content-security-policy",
      ) ?? "";
    const rule = (name: string) =>
      policy
        .split(";")
        .map((part) => part.trim())
        .find((part) => part.startsWith(`${name} `) || part === name);
    // Its own origin, apart from the app's: no storage, no credentials, no app address to call.
    expect(rule("sandbox")).toBe("sandbox allow-scripts");
    expect(policy).not.toContain("allow-same-origin");
    expect(rule("default-src")).toBe("default-src 'none'");
    // No requests from script, no forms, no frames, no base address to bend links with.
    expect(rule("connect-src")).toBe("connect-src 'none'");
    expect(rule("form-action")).toBe("form-action 'none'");
    expect(rule("frame-src")).toBe("frame-src 'none'");
    expect(rule("base-uri")).toBe("base-uri 'none'");
    expect(rule("script-src")).toBe("script-src 'unsafe-inline' https:");
  });

  it("serves a module's page with the network open only through its own signed address (decision 323)", async () => {
    const { pages } = setup();
    const { page } = await pages.save(HTML);
    const address = pages.signedUrl(page, { network: true }) ?? "";
    expect(address).toMatch(/&net=1&sig=/);
    const served = await fetchPage(pages, address);
    expect(served.status).toBe(200);
    const policy = served.headers.get("content-security-policy") ?? "";
    expect(policy).toContain("connect-src http: https: ws: wss:");
    expect(policy).toContain("frame-src http: https:");
    expect(policy).toContain("sandbox allow-scripts");
    expect(policy).not.toContain("allow-same-origin");
    // The plain address's signature does not open the network, nor does adding net=1 to it.
    const plain = pages.signedUrl(page) ?? "";
    expect((await fetchPage(pages, plain.replace("&sig=", "&net=1&sig="))).status).toBe(404);
    expect((await fetchPage(pages, address.replace("&net=1", ""))).status).toBe(404);
  });

  it("puts the app's bridge ahead of the agent's page, which stays as written", () => {
    const document = pageDocument(HTML);
    expect(document.startsWith("<!doctype html>")).toBe(true);
    expect(document.endsWith(HTML)).toBe(true);
    expect(document.indexOf("codeforgePage")).toBeLessThan(document.indexOf(HTML));
  });

  it("gives every page window.codeforge, which asks the app through messages (decision 319)", async () => {
    const document = pageDocument(HTML);
    expect(document.indexOf("window.codeforge")).toBeLessThan(document.indexOf(HTML));
    // The page's side of the door, run with a stand-in for the frame's parent.
    const scripts = [...document.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    const api = scripts.find((code) => code?.includes("window.codeforge")) ?? "";
    const sent: Record<string, unknown>[] = [];
    const listeners: ((e: { source: unknown; data: unknown }) => void)[] = [];
    const parent = { postMessage: (m: Record<string, unknown>) => sent.push(m) };
    const window: Record<string, unknown> = {};
    runInNewContext(api, {
      window,
      parent,
      addEventListener: (type: string, fn: (e: { source: unknown; data: unknown }) => void) => {
        if (type === "message") listeners.push(fn);
      },
      setTimeout,
      clearTimeout,
      console,
    });
    const codeforge = window.codeforge as {
      read(name: string, params?: unknown): Promise<unknown>;
      data: {
        get(key?: string): Promise<unknown>;
        set(key: string, value: unknown): Promise<unknown>;
      };
    };
    const answer = (data: Record<string, unknown>, source: unknown = parent) => {
      for (const fn of listeners) fn({ source, data: { codeforgePage: 1, ...data } });
    };
    const reading = codeforge.read("files", { dir: "src" });
    expect(sent.at(-1)).toMatchObject({
      codeforgePage: 1,
      type: "request",
      op: "read",
      name: "files",
      params: { dir: "src" },
    });
    const id = sent.at(-1)?.id;
    // A reply from anywhere but the app is not an answer.
    answer({ type: "reply", id, ok: true, value: "forged" }, {});
    answer({ type: "reply", id, ok: true, value: ["a.ts"] });
    expect(await reading).toEqual(["a.ts"]);
    const refused = codeforge.read("changes");
    answer({ type: "reply", id: sent.at(-1)?.id, ok: false, error: "No." });
    await expect(refused).rejects.toThrow("No.");
    const note = codeforge.data.get("note");
    answer({ type: "reply", id: sent.at(-1)?.id, ok: true, value: { data: { note: "hi" } } });
    expect(await note).toBe("hi");
    // Decision 320: acting, writing and running are requests like any other.
    const api320 = window.codeforge as Record<string, (...args: unknown[]) => Promise<unknown>>;
    void api320.send?.("hello");
    expect(sent.at(-1)).toMatchObject({ op: "send", value: "hello" });
    void api320.answer?.("ask_1", "allow");
    expect(sent.at(-1)).toMatchObject({
      op: "answer",
      params: { askId: "ask_1", optionId: "allow" },
    });
    void api320.write?.("a/b.png", "AAAA", { base64: true });
    expect(sent.at(-1)).toMatchObject({
      op: "write",
      params: { path: "a/b.png", base64: true },
      value: "AAAA",
    });
    void api320.run?.("ls", { timeoutMs: 999_999 });
    expect(sent.at(-1)).toMatchObject({ op: "run", params: { command: "ls", timeoutMs: 120_000 } });
  });

  it("sweeps pages no item shows after a day, and keeps the ones a thread still has", async () => {
    const { pages, db } = setup();
    const kept = await pages.save(HTML);
    const orphan = await pages.save("<p>orphan</p>");
    const fresh = await pages.save("<p>fresh</p>");
    db.prepare("INSERT INTO items (kind, payload) VALUES ('page', ?)").run(
      JSON.stringify({ page: kept.page, title: "Chart", bytes: kept.bytes }),
    );
    const old = new Date(Date.now() - 2 * DAY);
    for (const { page } of [kept, orphan]) {
      await utimes(path.join(dir, "pages", `${page}.html`), old, old);
    }
    expect(await pages.sweep()).toBe(1);
    expect((await readdir(path.join(dir, "pages"))).sort()).toEqual(
      [`${kept.page}.html`, `${fresh.page}.html`].sort(),
    );
  });

  it("keeps a custom module's page even when no item shows it (decision 319)", async () => {
    const { pages, db } = setup();
    const module = await pages.save("<p>module</p>");
    db.prepare("INSERT INTO custom_modules (id, data) VALUES ('mod_x', ?)").run(
      JSON.stringify({ page: module.page }),
    );
    const old = new Date(Date.now() - 2 * DAY);
    await utimes(path.join(dir, "pages", `${module.page}.html`), old, old);
    expect(await pages.sweep()).toBe(0);
  });
});
