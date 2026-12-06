import { readFile, rm, writeFile } from "node:fs/promises";

export class ServerAlreadyRunningError extends Error {
  readonly pid: number;
  constructor(pid: number, file: string) {
    super(`Another CodeForge server (pid ${pid}) is using this data directory (${file}).`);
    this.name = "ServerAlreadyRunningError";
    this.pid = pid;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Prevents two server processes from opening the same database. Stale locks are taken over. */
export async function acquireLock(file: string): Promise<{ release(): Promise<void> }> {
  const content = `${process.pid}\n`;
  try {
    await writeFile(file, content, { flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const pid = Number.parseInt(await readFile(file, "utf8"), 10);
    if (Number.isInteger(pid) && pid !== process.pid && isAlive(pid)) {
      throw new ServerAlreadyRunningError(pid, file);
    }
    await writeFile(file, content);
  }
  return {
    async release() {
      const current = await readFile(file, "utf8").catch(() => "");
      if (current === content) await rm(file, { force: true });
    },
  };
}
