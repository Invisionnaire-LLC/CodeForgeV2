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
  // Raised from 400 KB for code highlighting: 26 chunks a reply fetches by language (decision 235).
  totalJs: 450 * 1024,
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
let totalCss = 0;
for (const name of readdirSync(assets)) {
  const size = gzipSync(readFileSync(path.join(assets, name))).length;
  if (name.endsWith(".js")) totalJs += size;
  if (name.endsWith(".css")) totalCss += size;
  if (name === entry) entryJs = size;
}
if (!entry || entryJs === 0) throw new Error("no entry script found in dist/index.html");
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
const rows = [
  ["entry js", entryJs, BUDGET.entryJs],
  ["all js", totalJs, BUDGET.totalJs],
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
