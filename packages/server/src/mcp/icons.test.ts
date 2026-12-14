import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createMcpIcons, iconLinks, iconSource, siteOf } from "./icons.ts";

describe("where an MCP server's logo comes from (decision 326)", () => {
  it("uses the site a remote server runs at", () => {
    expect(siteOf("mcp.linear.app")).toBe("linear.app");
    expect(siteOf("api.example.co.uk")).toBe("example.co.uk");
    expect(iconSource("anything", "mcp.sentry.dev")).toBe("sentry.dev");
    // The list wins over an API's host.
    expect(iconSource("awspricing", "knowledge-mcp.global.api.aws")).toBe("aws.amazon.com");
  });

  it("never this machine or its network", () => {
    for (const host of ["localhost", "127.0.0.1", "[::1]", "10.0.0.5", "nas.local", "intranet"]) {
      expect(siteOf(host), host).toBeNull();
    }
    // A remote server on the network falls back to its name.
    expect(iconSource("github", "192.168.1.20")).toBe("github.com");
  });

  it("looks a name up in the fixed list, however it is spelled", () => {
    expect(iconSource("claude.ai Google Calendar")).toMatch(/^https:\/\/www\.gstatic\.com\//);
    expect(iconSource("claude_ai_Gmail")).toMatch(/gmail/);
    expect(iconSource("Atlassian Rovo")).toBe("atlassian.com");
    expect(iconSource("unityMCP")).toBe("unity.com");
    expect(iconSource("plugin:Notion:notion")).toBe("notion.com");
  });

  it("gives none for a name it does not know", () => {
    expect(iconSource("my-own-tools")).toBeNull();
    expect(iconSource("evil.example.com")).toBeNull();
  });
});

describe("a page's icons", () => {
  it("lists them best first, https only, without mask icons", () => {
    const html = `<head>
      <link rel="icon" href="/favicon-16.png" sizes="16x16">
      <link rel="mask-icon" href="/mask.svg">
      <link rel="apple-touch-icon" href="/apple.png">
      <link rel='icon' type='image/svg+xml' href='https://cdn.example.com/logo.svg'>
      <link rel="shortcut icon" href="http://example.com/old.ico">
    </head>`;
    expect(iconLinks(html, "https://example.com/home")).toEqual([
      "https://cdn.example.com/logo.svg",
      "https://example.com/apple.png",
      "https://example.com/favicon-16.png",
    ]);
  });
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function fakeFetch(routes: Record<string, () => Response>) {
  const asked: string[] = [];
  const fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    asked.push(url);
    return routes[url]?.() ?? new Response("no", { status: 404 });
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

const page = (html: string) => () =>
  new Response(html, { headers: { "content-type": "text/html" } });
const png = () => () => new Response(PNG, { headers: { "content-type": "image/png" } });

describe("fetching logos", () => {
  const dir = () => mkdtempSync(path.join(tmpdir(), "mcp-icons-"));

  it("reads the site's page for its icon, then keeps it", async () => {
    const { fetch, asked } = fakeFetch({
      "https://linear.app/": page('<link rel="icon" href="/icon.png" sizes="64x64">'),
      "https://linear.app/icon.png": png(),
    });
    const folder = dir();
    const icons = createMcpIcons({ dir: folder, fetch, now: () => 0 });
    const got = await icons.get(["linear.app", "linear.app"]);
    expect(got.get("linear.app")).toBe(
      `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`,
    );
    expect(asked).toEqual(["https://linear.app/", "https://linear.app/icon.png"]);
    // A new server process reads it from the folder, asking nothing.
    const again = createMcpIcons({ dir: folder, fetch, now: () => 0 });
    expect((await again.get(["linear.app"])).has("linear.app")).toBe(true);
    expect(asked).toHaveLength(2);
  });

  it("falls back to /favicon.ico, and remembers a site with none for a week", async () => {
    let now = 0;
    const { fetch, asked } = fakeFetch({ "https://none.dev/": page("<title>x</title>") });
    const icons = createMcpIcons({ dir: dir(), fetch, now: () => now });
    expect((await icons.get(["none.dev"])).size).toBe(0);
    expect(asked).toEqual(["https://none.dev/", "https://none.dev/favicon.ico"]);
    await icons.get(["none.dev"]);
    expect(asked).toHaveLength(2);
    now = 8 * 24 * 3600_000;
    await icons.get(["none.dev"]);
    expect(asked).toHaveLength(4);
  });

  it("follows no redirect to this machine's network, and takes no page as a logo", async () => {
    const { fetch, asked } = fakeFetch({
      "https://site.com/": () =>
        new Response(null, { status: 302, headers: { location: "http://10.0.0.1/" } }),
      "https://site.com/favicon.ico": page("<html>not an image</html>"),
    });
    const icons = createMcpIcons({ dir: dir(), fetch, now: () => 0 });
    expect((await icons.get(["site.com"])).size).toBe(0);
    expect(asked).not.toContain("http://10.0.0.1/");
  });

  it("refuses a logo too large to send", async () => {
    const { fetch } = fakeFetch({
      "https://www.gstatic.com/big.png": () =>
        new Response(new Uint8Array(100 * 1024), { headers: { "content-type": "image/png" } }),
    });
    const icons = createMcpIcons({ dir: dir(), fetch, now: () => 0 });
    expect((await icons.get(["https://www.gstatic.com/big.png"])).size).toBe(0);
  });
});
