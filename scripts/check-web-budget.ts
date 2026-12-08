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
  entryJs: 280 * 1024,
  totalJs: 400 * 1024,
  // What a reply may need to be drawn, each one file fetched on first use: the code highlighter
  // (decision 235) and the diagram renderer (decision 236). Not part of `totalJs`.
  replyJs: 320 * 1024,
  totalCss: 12 * 1024,
};

const assets = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../packages/web/dist/assets",
);
const index = readFileSync(path.join(assets, "..", "index.html"), "utf8");
const entry = index.match(/src="\/assets\/([^"]+\.js)"/)?.[1];
let entryJs = 0;
let totalJs = 0;
let replyJs = 0;
let totalCss = 0;
for (const name of readdirSync(assets)) {
  const size = gzipSync(readFileSync(path.join(assets, name))).length;
  if (/^(highlightEngine|diagramEngine)-.*\.js$/.test(name)) replyJs += size;
  else if (name.endsWith(".js")) totalJs += size;
  if (name.endsWith(".css")) totalCss += size;
  if (name === entry) entryJs = size;
}
if (!entry || entryJs === 0) throw new Error("no entry script found in dist/index.html");
if (replyJs === 0) throw new Error("no highlightEngine or diagramEngine chunk in dist/assets");
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const rows = [
  ["entry js", entryJs, BUDGET.entryJs],
  ["app js", totalJs, BUDGET.totalJs],
  ["reply js", replyJs, BUDGET.replyJs],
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
