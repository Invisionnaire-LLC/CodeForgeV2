import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Clock } from "@codeforge/shared";

/** The largest page an agent may show, in bytes of HTML. */
export const PAGE_LIMIT = 384 * 1024;
const URL_TTL_MS = 10 * 60_000;
const UNUSED_TTL_MS = 24 * 60 * 60_000;

/**
 * What a page may do (decision 238). `sandbox allow-scripts` gives it an origin of its own, so
 * it has no storage, no credentials and nothing of the app's; it may run its own script and
 * load scripts, styles, fonts and images over HTTPS, and nothing else: no requests from script,
 * no forms, no frames.
 */
const PAGE_CSP = csp(false);

/**
 * A custom module that may use the network (decision 323) gets its page with the network open:
 * requests, sockets, frames and resources over http and https. The frame's sandbox is the same,
 * so it still has an origin of its own and nothing of the app's.
 */
const NETWORK_CSP = csp(true);

function csp(network: boolean): string {
  const net = network ? " http: https: ws: wss:" : "";
  const web = network ? " http: https:" : " https:";
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline'${web}`,
    `style-src 'unsafe-inline'${web}`,
    `img-src data: blob:${web}`,
    `font-src data:${web}`,
    `media-src data: blob:${web}`,
    `connect-src ${network ? net.trim() : "'none'"}`,
    "form-action 'none'",
    `frame-src ${network ? web.trim() : "'none'"}`,
    "base-uri 'none'",
    "sandbox allow-scripts",
  ].join("; ");
}

/**
 * Defaults a page starts from: the app's light colours under the names the app's own
 * stylesheet uses, until the client sends the theme in use.
 */
const BASE_STYLE =
  "<style>:root{color-scheme:light dark;--bg:#f4f4f5;--card:#fff;--card-border:#e4e4e7;" +
  "--text:#18181b;--text-muted:#62626b;--hover:#efeff1;--accent:#2f62d6;--accent-text:#fff;" +
  "--danger:#c4372f;--warning:#b97a0a;--success:#2f9c5a;--font-ui:system-ui,sans-serif;" +
  "--font-code:ui-monospace,monospace;--radius:12px}html{background:transparent}" +
  "body{margin:0;padding:12px;font:14px/1.5 var(--font-ui);color:var(--text)}</style>";

/**
 * The page's side of the bridge to the thread it is shown in: it takes the theme's variables
 * from the frame's parent and tells it how tall the content is. The page stays hidden until the
 * theme arrives (or 400 ms pass), so a dark theme does not flash a light page.
 */
const BRIDGE = `<script>(()=>{
const root=document.documentElement,say=(m)=>parent.postMessage({codeforgePage:1,...m},"*");
root.style.visibility="hidden";
const show=()=>{root.style.visibility=""};
setTimeout(show,400);
addEventListener("message",(e)=>{
const d=e.data;
if(e.source!==parent||!d||d.codeforgePage!==1||d.type!=="theme")return;
for(const k of Object.keys(d.vars||{}))if(k.startsWith("--"))root.style.setProperty(k,String(d.vars[k]));
if(d.mode==="light"||d.mode==="dark")root.style.colorScheme=d.mode;
show();
});
const size=()=>say({type:"size",height:Math.ceil(root.getBoundingClientRect().height)});
addEventListener("DOMContentLoaded",()=>{say({type:"ready"});size();new ResizeObserver(size).observe(root)});
addEventListener("load",size);
})()</script>`;

/**
 * The page's side of a custom module's one door to the app (decisions 319, 323):
 * `window.codeforge` sends requests to the frame's parent and waits for its reply. A page shown
 * in a thread has it too, and nothing answers there: each request gives up after 10 seconds, or a
 * command's own timeout and 5 more.
 */
const MODULE_API = `<script>(()=>{
let next=0;const waiting=new Map(),watchers=new Map();
const say=(m)=>parent.postMessage({codeforgePage:1,...m},"*");
const ask=(m,ms)=>new Promise((ok,no)=>{const id=++next;
const timer=setTimeout(()=>{waiting.delete(id);no(new Error("No answer from CodeForge."))},ms||10000);
waiting.set(id,{ok,no,timer});say({type:"request",id,...m})});
addEventListener("message",(e)=>{
const d=e.data;
if(e.source!==parent||!d||d.codeforgePage!==1)return;
if(d.type==="reply"){const w=waiting.get(d.id);if(!w)return;waiting.delete(d.id);clearTimeout(w.timer);
if(d.ok)w.ok(d.value);else w.no(new Error(String(d.error||"Refused.")));return}
if(d.type==="update")for(const fn of watchers.get(d.name)||[]){try{fn(d.value)}catch(x){console.error(x)}}
});
const op=(o,params,value,ms)=>ask({op:o,...(params===undefined?{}:{params}),...(value===undefined?{}:{value})},ms);
window.codeforge={
read:(name,params)=>ask(params===undefined?{op:"read",name}:{op:"read",name,params}),
on(name,fn){if(!watchers.has(name)){watchers.set(name,new Set());say({type:"request",id:0,op:"watch",name})}
watchers.get(name).add(fn);return()=>watchers.get(name).delete(fn)},
data:{
async get(key){const all=((await ask({op:"data.get"}))||{}).data||{};
return key===undefined?all:Object.prototype.hasOwnProperty.call(all,key)?all[key]:null},
set:(key,value)=>ask({op:"data.set",key,value:value===undefined?null:value})},
send:(text)=>op("send",undefined,String(text)),
compose:(text)=>op("compose",undefined,String(text)),
answer:(askId,optionId)=>op("answer",{askId:String(askId),optionId:String(optionId)}),
stop:()=>op("stop"),
preview:(url)=>op("preview",{url:String(url)}),
write:(path,content,o)=>op("write",{path:String(path),base64:!!(o&&o.base64)},String(content),60000),
run:(command,o)=>{const t=Math.min(Math.max(Number(o&&o.timeoutMs)||30000,100),120000);
return op("run",{command:String(command),timeoutMs:t},undefined,t+5000)}
};
})()</script>`;

/** The document a page is served as: the app's defaults and bridges, then the agent's HTML. */
export function pageDocument(html: string): string {
  return `<!doctype html>${BASE_STYLE}${BRIDGE}${MODULE_API}${html}`;
}

export interface Pages {
  /** Stores a page by its content. Throws when it is empty or over `PAGE_LIMIT`. */
  save(html: string): Promise<{ page: string; bytes: number }>;
  /** The stored HTML, as the agent wrote it; null when it is not stored. */
  read(page: string): Promise<string | null>;
  /**
   * A short-lived address for a frame to load the page from; null when it is not stored. With
   * `network`, the page is served with the network open (a custom module's, decision 323).
   */
  signedUrl(page: string, options?: { network?: boolean }): string | null;
  serve(page: string, query: URLSearchParams, res: ServerResponse): Promise<boolean>;
  /** Maintenance: pages no item shows any more, a day after they were written. */
  sweep(): Promise<number>;
}

/**
 * HTML pages agents show in a thread (`show_page`), kept in `<data>/pages` by content hash and
 * never inside a project.
 */
export function createPages(deps: { db: DatabaseSync; dataDir: string; clock: Clock }): Pages {
  const root = path.join(deps.dataDir, "pages");
  const secret = randomBytes(32);
  const fileOf = (page: string) => path.join(root, `${page}.html`);
  const known = (page: string) => /^[0-9a-f]{64}$/.test(page) && existsSync(fileOf(page));
  const sign = (page: string, exp: number, net: boolean) =>
    createHmac("sha256", secret)
      .update(`${page}:${exp}${net ? ":net" : ""}`)
      .digest("base64url");

  return {
    async save(html) {
      if (html.trim() === "") throw new Error("The page is empty.");
      const bytes = Buffer.byteLength(html);
      if (bytes > PAGE_LIMIT) {
        throw new Error(`The page is too large: ${bytes} bytes, and the limit is ${PAGE_LIMIT}.`);
      }
      const page = createHash("sha256").update(html).digest("hex");
      if (!existsSync(fileOf(page))) {
        await mkdir(root, { recursive: true });
        const temp = path.join(root, `${randomBytes(8).toString("hex")}.tmp`);
        await writeFile(temp, html);
        await rename(temp, fileOf(page));
      }
      return { page, bytes };
    },

    async read(page) {
      if (!known(page)) return null;
      return readFile(fileOf(page), "utf8").catch(() => null);
    },

    signedUrl(page, options) {
      if (!known(page)) return null;
      const exp = deps.clock.now() + URL_TTL_MS;
      const net = options?.network === true;
      return `/api/pages/${page}?exp=${exp}${net ? "&net=1" : ""}&sig=${sign(page, exp, net)}`;
    },

    async serve(page, query, res) {
      const exp = Number(query.get("exp") ?? 0);
      if (!known(page) || !(exp >= deps.clock.now())) return false;
      const net = query.get("net") === "1";
      const expected = Buffer.from(sign(page, exp, net));
      const given = Buffer.from(query.get("sig") ?? "");
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
      const html = await readFile(fileOf(page), "utf8").catch(() => null);
      if (html === null) return false;
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "cache-control": "private, max-age=600",
        "content-security-policy": net ? NETWORK_CSP : PAGE_CSP,
      });
      res.end(pageDocument(html));
      return true;
    },

    async sweep() {
      const names = await readdir(root).catch(() => [] as string[]);
      if (names.length === 0) return 0;
      const shown = new Set<string>();
      for (const row of deps.db.prepare("SELECT payload FROM items WHERE kind = 'page'").all()) {
        try {
          const page = (JSON.parse(String(row.payload)) as { page?: unknown }).page;
          if (typeof page === "string") shown.add(page);
        } catch {
          // A payload that does not parse shows no page.
        }
      }
      // A custom module's page stays while the module does (decision 319).
      for (const row of deps.db.prepare("SELECT data FROM custom_modules").all()) {
        try {
          const page = (JSON.parse(String(row.data)) as { page?: unknown }).page;
          if (typeof page === "string") shown.add(page);
        } catch {
          // A record that does not parse names no page.
        }
      }
      const cutoff = deps.clock.now() - UNUSED_TTL_MS;
      let removed = 0;
      for (const name of names) {
        if (shown.has(name.replace(/\.html$/, ""))) continue;
        const file = path.join(root, name);
        const info = await stat(file).catch(() => null);
        // A page is written before its item is recorded, so a new file is left alone.
        if (!info || info.mtimeMs > cutoff) continue;
        await rm(file, { force: true });
        removed += 1;
      }
      return removed;
    },
  };
}
