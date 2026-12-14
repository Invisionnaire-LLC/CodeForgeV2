import { createHash } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import path from "node:path";
import { Readable } from "node:stream";
import type { Logger } from "@codeforge/shared";

/**
 * Logos for the MCP module's rows (decision 327), fetched by this server the first time a server
 * is listed and kept in the data folder, so the page never reaches another site.
 *
 * Where a logo comes from is never a name an agent picks: a server is looked up by name in this
 * fixed list of sites (or, for Google's apps, of their logos), and one set up on this machine
 * that runs elsewhere and is not on it uses its own address's site. Otherwise it gets no logo.
 */
const KNOWN: Record<string, string> = {
  airtable: "airtable.com",
  asana: "asana.com",
  aws: "aws.amazon.com",
  atlassian: "atlassian.com",
  blender: "blender.org",
  box: "box.com",
  canva: "canva.com",
  claude: "claude.ai",
  clickup: "clickup.com",
  cloudflare: "cloudflare.com",
  confluence: "atlassian.com",
  context7: "context7.com",
  discord: "discord.com",
  dropbox: "dropbox.com",
  excalidraw: "excalidraw.com",
  figma: "figma.com",
  forgegui: "forgegui.com",
  github: "github.com",
  gitlab: "gitlab.com",
  gmail: "https://www.gstatic.com/images/branding/product/2x/gmail_2020q4_48dp.png",
  godot: "godotengine.org",
  googlecalendar: "https://www.gstatic.com/images/branding/product/2x/calendar_2020q4_48dp.png",
  googledrive: "https://www.gstatic.com/images/branding/product/2x/drive_2020q4_48dp.png",
  hubspot: "hubspot.com",
  huggingface: "huggingface.co",
  intercom: "intercom.com",
  jira: "atlassian.com",
  linear: "linear.app",
  lucid: "lucid.co",
  monday: "monday.com",
  notion: "notion.com",
  paypal: "paypal.com",
  playwright: "playwright.dev",
  postgres: "postgresql.org",
  sentry: "sentry.io",
  slack: "slack.com",
  stripe: "stripe.com",
  supabase: "supabase.com",
  todoist: "todoist.com",
  trello: "trello.com",
  unity: "unity.com",
  vercel: "vercel.com",
  webflow: "webflow.com",
  zapier: "zapier.com",
};

/** A server's name as the list knows it: "claude.ai Google Calendar" → "googlecalendar". */
function nameKey(name: string): string {
  return (name.split(":").at(-1) ?? name)
    .toLowerCase()
    .replace(/^claude[._ ]ai[_ ]/, "")
    .replace(/[^a-z0-9]/g, "")
    .replace(/^mcp|mcp$|server$/g, "");
}

/**
 * The site of a host a server runs at, "mcp.linear.app" → "linear.app"; null for an address,
 * a name with no dot, or one that names this machine or its network.
 */
export function siteOf(host: string): string | null {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (isIP(name.replace(/^\[|\]$/g, "")) !== 0 || !name.includes(".")) return null;
  if (/(^|\.)(localhost|local|internal|lan|home|arpa|test)$/.test(name)) return null;
  const labels = name.split(".");
  // "example.co.uk" keeps three labels: a two-letter country under a short second level.
  const keep =
    labels.length > 2 && (labels.at(-1)?.length ?? 0) === 2 && (labels.at(-2)?.length ?? 0) <= 3
      ? 3
      : 2;
  return labels.slice(-keep).join(".");
}

/**
 * Where a server's logo comes from: a site, or a logo's own address; null for none. The list
 * wins over an address, which may be an API's host with no logo of its own ("api.aws").
 */
export function iconSource(name: string, host?: string): string | null {
  const key = nameKey(name);
  // "Atlassian Rovo", "unityMCP-bridge", "awspricing": a listed name the server's starts with.
  const known =
    key.length < 3
      ? undefined
      : (KNOWN[key] ?? KNOWN[Object.keys(KNOWN).find((k) => key.startsWith(k)) ?? ""]);
  if (known) return known;
  return host ? siteOf(host) : null;
}

/**
 * The icons a page's head names, best first: the largest given size, a scalable one, the
 * apple-touch-icon (180 px when unsized), then any other. Monochrome mask icons are left out.
 */
export function iconLinks(html: string, base: string): string[] {
  const found: { url: string; score: number }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const attr = (name: string) =>
      new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")
        .exec(tag)
        ?.slice(1)
        .find((v) => v !== undefined);
    const rel = (attr("rel") ?? "").toLowerCase().split(/\s+/);
    if (!rel.some((r) => r === "icon" || r === "apple-touch-icon")) continue;
    const href = attr("href");
    if (!href) continue;
    let url: URL;
    try {
      url = new URL(href.replace(/&amp;/g, "&"), base);
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    const sizes = /(\d+)x\d+/i.exec(attr("sizes") ?? "");
    const svg = /svg/i.test(attr("type") ?? "") || url.pathname.endsWith(".svg");
    const score = sizes
      ? Math.min(Number(sizes[1]), 256)
      : svg
        ? 200
        : rel.includes("apple-touch-icon")
          ? 180
          : 32;
    found.push({ url: url.href, score });
  }
  return found.sort((a, b) => b.score - a.score).map((f) => f.url);
}

const IMAGE = /^image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/;
const PAGE_BYTES = 512 * 1024;
/** A logo is sent to every client that lists the server, so it stays small. */
const ICON_BYTES = 48 * 1024;
const TIMEOUT_MS = 6_000;
/** A site that gave no logo is asked again after a week. */
const RETRY_MS = 7 * 24 * 3600_000;

type Cached = { data: string } | { failed: number };

/**
 * Addresses a logo is never fetched from: this machine, its networks (Tailscale's 100.64/10
 * included), link-local (cloud metadata), and the special, multicast and reserved ranges.
 */
const BLOCKED = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  BLOCKED.addSubnet(net, bits, "ipv4");
}
for (const [net, bits] of [
  ["::", 127],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["2001:db8::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const) {
  BLOCKED.addSubnet(net, bits, "ipv6");
}

/**
 * Whether a resolved address is out on the internet, so a logo may be fetched from it. An
 * IPv4 address written as IPv6 ("::ffff:10.0.0.1") is judged as the IPv4 address it is.
 */
export function publicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const ip = mapped ?? address;
  const family = isIP(ip);
  if (family === 0) return false;
  return !BLOCKED.check(ip, family === 4 ? "ipv4" : "ipv6");
}

interface Resolved {
  address: string;
  family: number;
}

/** One GET of a logo or a site's page, sent to the address given, never one looked up again. */
type IconFetch = (
  url: string,
  init: { to: Resolved; signal: AbortSignal; headers: Record<string, string> },
) => Promise<Response>;

/**
 * The real GET: https to the vetted address, the certificate still checked against the URL's
 * host, so a name that changes its answer between the check and the connection (DNS rebinding)
 * cannot send it elsewhere. No redirect is followed and nothing is decompressed.
 */
const pinnedFetch: IconFetch = (url, init) =>
  new Promise((resolve, reject) => {
    const sent = request(
      url,
      {
        method: "GET",
        signal: init.signal,
        headers: { ...init.headers, "accept-encoding": "identity" },
        lookup: (_host, options, done) => {
          if ((options as { all?: boolean }).all) {
            (done as (e: null, all: Resolved[]) => void)(null, [init.to]);
          } else {
            done(null, init.to.address, init.to.family);
          }
        },
      },
      (res) => {
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
          if (typeof value === "string") headers.set(name, value);
          else if (Array.isArray(value)) for (const v of value) headers.append(name, v);
        }
        const status = res.statusCode ?? 502;
        const empty = status === 204 || status === 304 || (status >= 300 && status < 400);
        if (empty) res.resume();
        resolve(
          new Response(empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), {
            status,
            headers,
          }),
        );
      },
    );
    sent.on("error", reject);
    sent.end();
  });

export interface McpIcons {
  /** Data URLs by source, for those that have a logo; missing ones are fetched first. */
  get(sources: readonly string[]): Promise<Map<string, string>>;
}

export function createMcpIcons(deps: {
  dir: string;
  now(): number;
  logger?: Logger;
  /** Tests answer here; the server sends a pinned https request. */
  fetch?: IconFetch;
  /** Tests answer here; the server asks the system's resolver for every address. */
  lookup?: (host: string) => Promise<Resolved[]>;
}): McpIcons {
  const get = deps.fetch ?? pinnedFetch;
  const lookup = deps.lookup ?? ((host: string) => dnsLookup(host, { all: true }));
  const memory = new Map<string, Cached>();
  const pending = new Map<string, Promise<Cached>>();
  const fileOf = (source: string) =>
    path.join(deps.dir, `${createHash("sha256").update(source).digest("hex").slice(0, 24)}.json`);

  /** The body, at most `max` bytes, or null when it is longer or the request fails. */
  const download = async (start: string, max: number) => {
    let url = start;
    let response: Response | null = null;
    // Redirects are followed here, a few at most, each to https and off this machine's network:
    // every hop's name is looked up, refused if any address it gives is not public, and the
    // request goes to the address that passed.
    for (let hop = 0; hop < 4; hop += 1) {
      const at = new URL(url);
      if (at.protocol !== "https:" || !siteOf(at.hostname)) return null;
      const addresses = await lookup(at.hostname);
      const to = addresses[0];
      if (!to || !addresses.every((a) => publicAddress(a.address))) return null;
      const got = await get(url, {
        to,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: "text/html,image/*;q=0.9,*/*;q=0.5" },
      });
      const next = got.status >= 300 && got.status < 400 ? got.headers.get("location") : null;
      if (!next) {
        response = got;
        break;
      }
      await got.body?.cancel();
      url = new URL(next, url).href;
    }
    if (!response?.ok || !response.body) return null;
    const final = new URL(url);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > max) return null;
      chunks.push(chunk);
    }
    const type = (response.headers.get("content-type") ?? "").split(";")[0]?.trim() ?? "";
    return { bytes: Buffer.concat(chunks), type, url: final.href };
  };

  const image = async (url: string): Promise<string | null> => {
    const got = await download(url, ICON_BYTES).catch(() => null);
    if (!got || got.bytes.length === 0) return null;
    // Some sites send their .ico as octet-stream.
    const type =
      got.type === "application/octet-stream" && url.endsWith(".ico") ? "image/x-icon" : got.type;
    if (!IMAGE.test(type)) return null;
    return `data:${type};base64,${got.bytes.toString("base64")}`;
  };

  const fetchIcon = async (source: string): Promise<string | null> => {
    if (source.startsWith("https://")) return image(source);
    const page = await download(`https://${source}/`, PAGE_BYTES).catch(() => null);
    const candidates = page ? iconLinks(page.bytes.toString("utf8"), page.url) : [];
    candidates.push(`https://${source}/favicon.ico`);
    for (const url of candidates.slice(0, 4)) {
      const data = await image(url);
      if (data) return data;
    }
    return null;
  };

  const load = async (source: string): Promise<Cached> => {
    const known = memory.get(source);
    if (known && ("data" in known || deps.now() - known.failed < RETRY_MS)) return known;
    if (!known) {
      const saved = await readFile(fileOf(source), "utf8").then(
        (text) => JSON.parse(text) as Cached,
        () => null,
      );
      if (saved && ("data" in saved || deps.now() - saved.failed < RETRY_MS)) {
        memory.set(source, saved);
        return saved;
      }
    }
    const data = await fetchIcon(source).catch(() => null);
    const cached: Cached = data ? { data } : { failed: deps.now() };
    if (!data) deps.logger?.info("no logo for an MCP server's site", { source });
    memory.set(source, cached);
    await mkdir(deps.dir, { recursive: true })
      .then(() => writeFile(fileOf(source), JSON.stringify(cached)))
      .catch(() => {});
    return cached;
  };

  return {
    async get(sources) {
      const unique = [...new Set(sources)];
      const results = await Promise.all(
        unique.map((source) => {
          let job = pending.get(source);
          if (!job) {
            job = load(source).finally(() => pending.delete(source));
            pending.set(source, job);
          }
          return job.then((cached) => [source, cached] as const);
        }),
      );
      const icons = new Map<string, string>();
      for (const [source, cached] of results) if ("data" in cached) icons.set(source, cached.data);
      return icons;
    },
  };
}
