/**
 * Payload budget (11, notes/spikes/installer-size.md): fails the build when the installer, the
 * unpacked app or its file count grows past the budget for the platform being packaged. Nothing
 * is excluded: the unpacked folder is exactly what the installer lays down. Symbolic links count
 * as entries but are not followed: macOS frameworks link `Versions/Current` to `Versions/A`, and
 * following them counted Electron's framework three times. The macOS and Linux ceilings are the
 * measured builds plus about 20% headroom (notes/budgets.md).
 */
import { existsSync, lstatSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const MB = 1024 * 1024;
const TARGETS = {
  win32: {
    installer: ".exe",
    unpacked: "win-unpacked",
    installerBytes: 130 * MB,
    unpackedBytes: 360 * MB,
    files: 60,
  },
  darwin: {
    installer: ".dmg",
    unpacked: "mac-arm64",
    installerBytes: 125 * MB,
    unpackedBytes: 300 * MB,
    // 110 from 90: the web client's split chunks (decision 301).
    files: 110,
  },
  linux: {
    installer: ".AppImage",
    unpacked: "linux-unpacked",
    installerBytes: 120 * MB,
    unpackedBytes: 320 * MB,
    files: 45,
  },
} as const;
const target = TARGETS[process.platform as keyof typeof TARGETS];
if (!target) throw new Error(`no payload budget for ${process.platform}`);
const BUDGET = target;

const dist = path.resolve(import.meta.dirname, "..", "dist");
const unpacked = path.join(dist, target.unpacked);
if (!existsSync(unpacked)) throw new Error(`no ${target.unpacked} in dist/`);

function walk(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const info = lstatSync(full);
    if (info.isDirectory()) {
      const inner = walk(full);
      files += inner.files;
      bytes += inner.bytes;
    } else {
      files += 1;
      bytes += info.size;
    }
  }
  return { files, bytes };
}

const installer = readdirSync(dist).find((n) => n.endsWith(target.installer));
if (!installer) throw new Error("no installer in dist/");
const installerBytes = statSync(path.join(dist, installer)).size;
const { files, bytes } = walk(unpacked);
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

const rows = [
  [
    "installer",
    mb(installerBytes),
    mb(BUDGET.installerBytes),
    installerBytes <= BUDGET.installerBytes,
  ],
  ["unpacked", mb(bytes), mb(BUDGET.unpackedBytes), bytes <= BUDGET.unpackedBytes],
  ["files", String(files), String(BUDGET.files), files <= BUDGET.files],
] as const;
for (const [name, actual, limit, ok] of rows) {
  console.log(
    `${ok ? "ok  " : "OVER"}  ${name.padEnd(10)} ${actual.padStart(10)}  (budget ${limit})`,
  );
}
if (rows.some((r) => !r[3])) {
  console.error("Payload budget exceeded.");
  process.exit(1);
}
