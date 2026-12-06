import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { en } from "../packages/web/src/i18n/en.ts";
import { checkCatalog, checkTranslation } from "./i18n.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = /\.(?:ts|tsx)$/;
const CATALOG = /^[a-z]{2}(?:-[A-Z]{2})?\.ts$/;

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (SOURCE.test(entry.name) && !entry.name.includes(".test.")) yield full;
  }
}

const files: { path: string; source: string; sendsKeys: boolean }[] = [];
for (const pkg of ["web", "core", "server", "client-runtime", "contracts"]) {
  for await (const file of walk(path.join(root, "packages", pkg, "src"))) {
    // Catalogs name every key; only code that uses them counts.
    if (CATALOG.test(path.basename(file)) && path.basename(path.dirname(file)) === "i18n") continue;
    files.push({
      path: path.relative(root, file),
      source: await readFile(file, "utf8"),
      sendsKeys: pkg === "core" || pkg === "server",
    });
  }
}
const report = checkCatalog(en, files);
for (const m of report.missing) console.error(`${m.where}: "${m.key}" is not in the catalog`);
for (const key of report.unused) console.error(`en.ts: "${key}" is never used`);
for (const key of report.badPlurals) console.error(`en.ts: "${key}" has a plural without "other"`);
let problems = report.missing.length + report.unused.length + report.badPlurals.length;

// Every other language's catalog against English (M8).
const i18nDir = path.join(root, "packages", "web", "src", "i18n");
const languages: string[] = [];
for (const name of await readdir(i18nDir)) {
  if (!CATALOG.test(name) || name === "en.ts") continue;
  const language = name.replace(/\.ts$/, "");
  // An import takes a URL: a Windows path ("D:\…") would read as a URL scheme.
  const url = pathToFileURL(path.join(i18nDir, name)).href;
  const module = (await import(url)) as Record<string, unknown>;
  const translation = module[language.replace("-", "")] as Record<string, string> | undefined;
  if (!translation) {
    console.error(`${name}: exports no catalog named ${language}`);
    problems += 1;
    continue;
  }
  languages.push(language);
  const t = checkTranslation(en, translation);
  for (const key of t.missing) console.error(`${name}: "${key}" is missing`);
  for (const key of t.extra) console.error(`${name}: "${key}" is not in en.ts`);
  for (const m of t.mismatched) {
    console.error(
      `${name}: "${m.key}" has {${m.found.join(", ")}}, en.ts has {${m.expected.join(", ")}}`,
    );
  }
  for (const key of t.badPlurals) console.error(`${name}: "${key}" has a plural without "other"`);
  problems += t.missing.length + t.extra.length + t.mismatched.length + t.badPlurals.length;
}
if (problems > 0) {
  console.error(`\n${problems} catalog problem(s).`);
  process.exitCode = 1;
} else {
  console.log(
    `Message catalog OK (${Object.keys(en).length} keys; translations: ${languages.join(", ") || "none"}).`,
  );
}
