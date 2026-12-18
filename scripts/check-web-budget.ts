/**
 * Web bundle budget (12, performance budgets; notes/budgets.md): fails CI when the built client
 * grows past its ceilings. Sizes are gzipped, as a browser downloads them. Run after
 * `pnpm --filter @codeforge/web build`.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const BUDGET = {
  // Raised from 280 KB, all of it in use, for artifacts: the card, the open tabs and their text
  // (decision 360). The view itself loads on first use. Raised from 285 KB, all of it in use,
  // for the extra theme tokens, theme styles and the built-in Cyber theme, which must be there
  // before the first paint (decision 368). Raised from 290 KB, all of it in use, for the events
  // themes animate, 1.2 KB, which must be there whenever a message is sent (decision 376).
  entryJs: 295 * 1024,
  // Raised from 400 KB when the gateway-accounts Settings had used it up and a reply's tables and
  // file links took it past (decision 303), from 420 KB when the preview's controls did
  // (decision 338), from 425 KB when resizing with folded tiles did (decision 351), and from
  // 430 KB for the sub-agents' Pixelings, 7 KB of sprites and scenes (decision 356), and from
  // 440 KB for artifacts and their spreadsheet formulas, 8 KB (decision 360), and from 450 KB for
  // the theme editor and the extra theme tokens, 4.5 KB (decision 368), and from 460 KB for
  // themes' particles, their engine a 1.5 KB file loaded only when a theme has some, after
  // editing a sent message had used the rest (decision 379).
  totalJs: 465 * 1024,
  // What a reply may need to be drawn, each one file fetched on first use: the code highlighter
  // (decision 235) and the diagram renderer (decision 236). Not part of `totalJs`.
  replyJs: 320 * 1024,
  // A language's catalog other than English (which is in the entry script), each one file a
  // client fetches only when that language is chosen, so only one is ever loaded. The largest
  // is checked, and none is part of `totalJs` (decision 271).
  langJs: 24 * 1024,
  // Tailwind's base styles and utilities sit beside the older stylesheet while screens move over
  // to it (decision 283); the older one shrinks as they do.
  // Raised from 16 KB, all of it in use, for the artifact view (decision 360).
  totalCss: 17 * 1024,
};

const assets = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../packages/web/dist/assets",
);
// The catalogs' chunks are named after their files, `i18n/es.ts` → `es-<hash>.js`.
const languages = readdirSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../packages/web/src/i18n"),
)
  .map((name) => name.match(/^([a-z]{2})\.ts$/)?.[1])
  .filter((code): code is string => code !== undefined && code !== "en");
const catalog = new RegExp(`^(${languages.join("|")})-[\\w-]+\\.js$`);
const index = readFileSync(path.join(assets, "..", "index.html"), "utf8");
const entry = index.match(/src="\/assets\/([^"]+\.js)"/)?.[1];
let entryJs = 0;
let totalJs = 0;
let replyJs = 0;
let langJs = 0;
let totalCss = 0;
for (const name of readdirSync(assets)) {
  const size = gzipSync(readFileSync(path.join(assets, name))).length;
  if (/^(highlightEngine|diagramEngine)-.*\.js$/.test(name)) replyJs += size;
  else if (languages.length > 0 && catalog.test(name)) langJs = Math.max(langJs, size);
  else if (name.endsWith(".js")) totalJs += size;
  if (name.endsWith(".css")) totalCss += size;
  if (name === entry) entryJs = size;
}
if (!entry || entryJs === 0) throw new Error("no entry script found in dist/index.html");
if (replyJs === 0) throw new Error("no highlightEngine or diagramEngine chunk in dist/assets");
if (languages.length > 0 && langJs === 0)
  throw new Error("no language catalog chunk in dist/assets");
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const rows = [
  ["entry js", entryJs, BUDGET.entryJs],
  ["app js", totalJs, BUDGET.totalJs],
  ["reply js", replyJs, BUDGET.replyJs],
  ["lang js", langJs, BUDGET.langJs],
  ["all css", totalCss, BUDGET.totalCss],
] as const;
for (const [name, actual, limit] of rows) {
  console.log(
    `${actual <= limit ? "ok  " : "OVER"}  ${name.padEnd(9)} ${kb(actual).padStart(9)} gz  (budget ${kb(limit)})`,
  );
}
if (rows.some(([, actual, limit]) => actual > limit)) {
  console.error("Web bundle budget exceeded.");
  process.exitCode = 1;
}
