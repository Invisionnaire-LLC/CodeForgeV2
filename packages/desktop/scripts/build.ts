/**
 * Builds the desktop app's inputs:
 *  - always: the Electron main and preload bundles (build/main.cjs, build/preload.cjs);
 *  - with --release: the server as one ESM file on Electron's Node, the web client, and only the
 *    PTY files the target needs (11, packaging: bundle the server, ship the target arch only).
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { build } from "esbuild";

const here = import.meta.dirname;
const pkgDir = path.resolve(here, "..");
const root = path.resolve(pkgDir, "../..");
const out = path.join(pkgDir, "build");
const release = process.argv.includes("--release");

// A release starts clean; a quick build replaces only the main and preload bundles.
if (release) rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: {
    main: path.join(pkgDir, "src/main.ts"),
    preload: path.join(pkgDir, "src/preload.ts"),
  },
  outdir: out,
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
  minify: release,
  logLevel: "warning",
});
console.log("bundled main and preload");

if (release) {
  // The server: one file, run by Electron's Node. Native and optional modules stay outside.
  const serverOut = path.join(out, "server");
  await build({
    entryPoints: [path.join(root, "packages/server/src/main.ts")],
    outfile: path.join(serverOut, "server.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    minify: true,
    define: { __CODEFORGE_BUILD_KIND__: '"installed"' },
    external: ["@lydell/node-pty", "bufferutil", "utf-8-validate"],
    banner: {
      js: 'import { createRequire as __cfRequire } from "node:module"; const require = __cfRequire(import.meta.url);',
    },
    logLevel: "warning",
    legalComments: "none",
  });
  console.log("bundled the server");

  // The PTY module and the target's prebuilt binaries only; no debug symbols (spike notes).
  const require = createRequire(path.join(root, "packages/server/package.json"));
  /** A package's folder (its exports may hide package.json): walk up from its main file. */
  const packageDir = (resolve: NodeJS.Require["resolve"], name: string) => {
    let dir = path.dirname(resolve(name));
    while (
      !existsSync(path.join(dir, "package.json")) ||
      !dir.replaceAll("\\", "/").endsWith(name)
    ) {
      const parent = path.dirname(dir);
      if (parent === dir) throw new Error(`cannot find ${name}`);
      dir = parent;
    }
    return dir;
  };
  const ptyDir = packageDir(require.resolve, "@lydell/node-pty");
  const platformPkg = `@lydell/node-pty-${process.platform}-${process.arch}`;
  const ptyRequire = createRequire(path.join(ptyDir, "package.json"));
  const platformDir = packageDir(ptyRequire.resolve, platformPkg);
  // The platform package is node-pty itself (the wrapper only picks it). As `server/pty`, because
  // electron-builder drops folders named node_modules from extra resources.
  cpSync(platformDir, path.join(serverOut, "pty"), {
    recursive: true,
    filter: (src) => !src.endsWith(".pdb") && !/README|LICENSE\.md$/i.test(path.basename(src)),
  });
  console.log(`copied ${platformPkg}`);

  // The web client, built fresh.
  execFileSync("pnpm", ["--filter", "@codeforge/web", "build"], {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  const webDist = path.join(root, "packages/web/dist");
  if (!existsSync(path.join(webDist, "index.html"))) throw new Error("web build missing");
  cpSync(webDist, path.join(out, "web"), {
    recursive: true,
    filter: (src) => !src.endsWith(".map"),
  });
  const count = (dir: string): number =>
    readdirSync(dir).reduce((n, name) => {
      const full = path.join(dir, name);
      return n + (statSync(full).isDirectory() ? count(full) : 1);
    }, 0);
  console.log(`release inputs: ${count(out)} files`);
}
