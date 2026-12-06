/**
 * Payload budget (11, notes/spikes/installer-size.md): fails the build when the Windows installer,
 * the unpacked app or its file count grows past the budget. Nothing is excluded: the unpacked
 * folder is exactly what the installer lays down.
 */
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

const BUDGET = {
  installerBytes: 130 * 1024 * 1024,
  unpackedBytes: 360 * 1024 * 1024,
  files: 60,
};

const dist = path.resolve(import.meta.dirname, "..", "dist");
const unpacked = path.join(dist, "win-unpacked");

function walk(dir: string): { files: number; bytes: number } {
  let files = 0;
  let bytes = 0;
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const info = statSync(full);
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

const installer = readdirSync(dist).find((n) => n.endsWith(".exe"));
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
