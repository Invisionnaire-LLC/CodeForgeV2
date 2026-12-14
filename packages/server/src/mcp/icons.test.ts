import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createMcpIcons, iconLinks, iconSource, publicAddress, siteOf } from "./icons.ts";

describe("where an MCP server's logo comes from (decision 327)", () => {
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

/** Every name resolves to a public address unless the test says otherwise. */
const PUBLIC = [{ address: "93.184.216.34", family: 4 }];

function fakeFetch(
  routes: Record<string, () => Response>,
  names: Record<string, { address: string; family: number }[]> = {},
) {
  const asked: string[] = [];
  const sentTo: string[] = [];
  const fetch = async (url: string, init: { to: { address: string } }) => {
    asked.push(url);
    sentTo.push(init.to.address);
    return routes[url]?.() ?? new Response("no", { status: 404 });
  };
  const lookup = async (host: string) => names[host] ?? PUBLIC;
  return { fetch, lookup, asked, sentTo };
}

const page = (html: string) => () =>
  new Response(html, { headers: { "content-type": "text/html" } });
const png = () => () => new Response(PNG, { headers: { "content-type": "image/png" } });

describe("addresses a logo may come from", () => {
  it("are public ones only", () => {
    expect(publicAddress("93.184.216.34")).toBe(true);
    expect(publicAddress("2606:4700::6810:84e5")).toBe(true);
    for (const inside of [
      "127.0.0.1",
      "10.1.2.3",
      "172.20.0.1",
      "192.168.1.10",
      "169.254.169.254",
      "100.101.102.103",
      "0.0.0.0",
      "224.0.0.1",
      "::1",
      "::",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "not an address",
    ]) {
      expect(publicAddress(inside), inside).toBe(false);
    }
  });
});

describe("fetching logos", () => {
  const dir = () => mkdtempSync(path.join(tmpdir(), "mcp-icons-"));

  it("reads the site's page for its icon, then keeps it", async () => {
    const { fetch, lookup, asked } = fakeFetch({
      "https://linear.app/": page('<link rel="icon" href="/icon.png" sizes="64x64">'),
      "https://linear.app/icon.png": png(),
    });
    const folder = dir();
    const icons = createMcpIcons({ dir: folder, fetch, lookup, now: () => 0 });
    const got = await icons.get(["linear.app", "linear.app"]);
    expect(got.get("linear.app")).toBe(
      `data:image/png;base64,${Buffer.from(PNG).toString("base64")}`,
    );
    expect(asked).toEqual(["https://linear.app/", "https://linear.app/icon.png"]);
    // A new server process reads it from the folder, asking nothing.
    const again = createMcpIcons({ dir: folder, fetch, lookup, now: () => 0 });
    expect((await again.get(["linear.app"])).has("linear.app")).toBe(true);
    expect(asked).toHaveLength(2);
  });

  it("falls back to /favicon.ico, and remembers a site with none for a week", async () => {
    let now = 0;
    const { fetch, lookup, asked } = fakeFetch({ "https://none.dev/": page("<title>x</title>") });
    const icons = createMcpIcons({ dir: dir(), fetch, lookup, now: () => now });
    expect((await icons.get(["none.dev"])).size).toBe(0);
    expect(asked).toEqual(["https://none.dev/", "https://none.dev/favicon.ico"]);
    await icons.get(["none.dev"]);
    expect(asked).toHaveLength(2);
    now = 8 * 24 * 3600_000;
    await icons.get(["none.dev"]);
    expect(asked).toHaveLength(4);
  });

  it("follows no redirect to this machine's network, and takes no page as a logo", async () => {
    const { fetch, lookup, asked } = fakeFetch({
      "https://site.com/": () =>
        new Response(null, { status: 302, headers: { location: "http://10.0.0.1/" } }),
      "https://site.com/favicon.ico": page("<html>not an image</html>"),
    });
    const icons = createMcpIcons({ dir: dir(), fetch, lookup, now: () => 0 });
    expect((await icons.get(["site.com"])).size).toBe(0);
    expect(asked).not.toContain("http://10.0.0.1/");
  });

  it("asks nothing of a name that resolves to this machine or its network", async () => {
    const { fetch, lookup, asked } = fakeFetch(
      { "https://10.0.0.1.nip.io/favicon.ico": png() },
      {
        "10.0.0.1.nip.io": [{ address: "10.0.0.1", family: 4 }],
        "mixed.example.com": [
          { address: "93.184.216.34", family: 4 },
          { address: "::ffff:127.0.0.1", family: 6 },
        ],
      },
    );
    const icons = createMcpIcons({ dir: dir(), fetch, lookup, now: () => 0 });
    expect((await icons.get(["10.0.0.1.nip.io", "mixed.example.com"])).size).toBe(0);
    expect(asked).toEqual([]);
  });

  it("follows no redirect to a name that resolves inside, and sends to the address it vetted", async () => {
    const { fetch, lookup, asked, sentTo } = fakeFetch(
      {
        "https://site.com/": () =>
          new Response(null, { status: 302, headers: { location: "https://inside.example.com/" } }),
      },
      { "inside.example.com": [{ address: "169.254.169.254", family: 4 }] },
    );
    const icons = createMcpIcons({ dir: dir(), fetch, lookup, now: () => 0 });
    await icons.get(["site.com"]);
    expect(asked).not.toContain("https://inside.example.com/");
    expect(sentTo.every((address) => address === "93.184.216.34")).toBe(true);
  });

  it("refuses a logo too large to send", async () => {
    const { fetch, lookup } = fakeFetch({
      "https://www.gstatic.com/big.png": () =>
        new Response(new Uint8Array(100 * 1024), { headers: { "content-type": "image/png" } }),
    });
    const icons = createMcpIcons({ dir: dir(), fetch, lookup, now: () => 0 });
    expect((await icons.get(["https://www.gstatic.com/big.png"])).size).toBe(0);
  });
});
