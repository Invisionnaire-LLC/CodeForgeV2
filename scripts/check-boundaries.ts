import { readdir, readFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkImport,
  checkManifest,
  extractImports,
  findUiLiterals,
  type Violation,
} from "./boundaries.ts";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = path.join(repoRoot, "packages");
const builtins = new Set(builtinModules.map((name) => name.replace(/^node:/, "")));
const SOURCE = /\.(?:ts|tsx|mts|js|mjs|jsx)$/;

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (SOURCE.test(entry.name)) yield full;
  }
}

async function main(): Promise<number> {
  const violations: Violation[] = [];
  const dirs = (await readdir(packagesDir, { withFileTypes: true })).filter((d) => d.isDirectory());

  for (const dir of dirs) {
    const pkg = dir.name;
    const pkgRoot = path.join(packagesDir, pkg);
    const manifest = JSON.parse(await readFile(path.join(pkgRoot, "package.json"), "utf8"));
    violations.push(...checkManifest(pkg, manifest));

    const srcDir = path.join(pkgRoot, "src");
    for await (const file of walk(srcDir)) {
      const relative = path.relative(pkgRoot, file).split(path.sep).join("/");
      const source = await readFile(file, "utf8");
      for (const specifier of extractImports(source)) {
        const violation = checkImport(pkg, relative, specifier, builtins);
        if (violation) violations.push(violation);
      }
      // UI text comes from the i18n catalog (12, rule 4).
      if (pkg === "web" && relative.endsWith(".tsx") && !relative.includes(".test.")) {
        for (const literal of findUiLiterals(source)) {
          violations.push({
            pkg,
            where: `${relative}:${literal.line}`,
            message: `user-facing text outside the i18n catalog: "${literal.text}"`,
          });
        }
      }
    }
  }

  for (const v of violations) console.error(`packages/${v.pkg}/${v.where}: ${v.message}`);
  if (violations.length > 0) {
    console.error(`\n${violations.length} boundary violation(s).`);
    return 1;
  }
  console.log(`Package boundaries OK (${dirs.length} packages).`);
  return 0;
}

process.exitCode = await main();
