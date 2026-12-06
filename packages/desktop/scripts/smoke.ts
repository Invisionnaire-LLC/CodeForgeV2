/**
 * Installed-app smoke test (11): install the built installer silently (per user), launch the
 * installed app with --smoke (project, replay thread, a run, a terminal, clean quit), check that no
 * CodeForge process is left, then uninstall. With --unpacked, runs dist/win-unpacked instead.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

const dist = path.resolve(import.meta.dirname, "..", "dist");
const unpackedOnly = process.argv.includes("--unpacked");

function runSmoke(exe: string): void {
  console.log(`smoke: ${exe}`);
  const result = spawnSync(exe, ["--smoke"], { encoding: "utf8", timeout: 180_000 });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (result.status !== 0 || !output.includes("SMOKE OK")) {
    console.error(output.slice(-4000));
    throw new Error(`smoke failed (exit ${result.status})`);
  }
  console.log("smoke: SMOKE OK");
}

function leftovers(installDir: string): number {
  const script = `@(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${installDir.replace(/'/g, "''")}', 'OrdinalIgnoreCase') }).Count`;
  const out = execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      encoding: "utf8",
    },
  );
  return Number(out.trim() || "0");
}

if (unpackedOnly) {
  const dir = path.join(dist, "win-unpacked");
  runSmoke(path.join(dir, "CodeForge.exe"));
  const left = leftovers(dir);
  if (left > 0) throw new Error(`${left} processes left running`);
  console.log("smoke: no processes left");
} else {
  const installer = readdirSync(dist).find((n) => /^CodeForge Setup .*\.exe$/.test(n));
  if (!installer) throw new Error("no installer in dist/; run `pnpm dist` first");
  const localAppData = process.env.LOCALAPPDATA ?? "";
  const installDir = path.join(localAppData, "Programs", "codeforge");
  const altDir = path.join(localAppData, "Programs", "CodeForge");
  console.log(`installing ${installer} (per user, silent)`);
  execFileSync(path.join(dist, installer), ["/S"], { stdio: "inherit" });
  const dir = [installDir, altDir].find((d) => existsSync(path.join(d, "CodeForge.exe")));
  if (!dir) throw new Error("installed app not found");
  try {
    runSmoke(path.join(dir, "CodeForge.exe"));
    const left = leftovers(dir);
    if (left > 0) throw new Error(`${left} processes left running`);
    console.log("smoke: no processes left");
  } finally {
    const uninstaller = readdirSync(dir).find((n) => /^Uninstall .*\.exe$/.test(n));
    if (uninstaller) {
      execFileSync(path.join(dir, uninstaller), ["/S"], { stdio: "inherit" });
      // The NSIS uninstaller relaunches itself from a temp copy: wait for the files to go.
      for (let i = 0; i < 60 && existsSync(path.join(dir, "CodeForge.exe")); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      console.log(
        existsSync(path.join(dir, "CodeForge.exe")) ? "uninstall still running" : "uninstalled",
      );
    }
  }
}
