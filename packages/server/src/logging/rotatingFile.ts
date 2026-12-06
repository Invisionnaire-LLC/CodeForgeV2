import { Buffer } from "node:buffer";
import { type FileHandle, mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";
import { formatJsonLine, type LogRecord } from "./logger.ts";

export interface RotatingFileOptions {
  filePath: string;
  /** Rotate before a write would push the file past this size. */
  maxBytes: number;
  /** Rotated files kept (`app.log.1` … `app.log.N`); the oldest is deleted. */
  maxFiles: number;
}

export interface RotatingFileSink {
  write(record: LogRecord): void;
  /** Resolves once everything written so far is on disk. */
  flush(): Promise<void>;
  close(): Promise<void>;
  /** Batches lost to write errors since start. */
  readonly failedBatches: number;
}

/**
 * Writes are queued and appended asynchronously in batches: a synchronous append stalls the
 * event loop on slow disks.
 */
export function createRotatingFileSink(options: RotatingFileOptions): RotatingFileSink {
  const { filePath, maxBytes, maxFiles } = options;
  let queue: string[] = [];
  let handle: FileHandle | null = null;
  let size = 0;
  let draining: Promise<void> | null = null;
  let failedBatches = 0;
  let closed = false;

  async function openHandle(): Promise<FileHandle> {
    await mkdir(path.dirname(filePath), { recursive: true });
    const opened = await open(filePath, "a");
    size = (await opened.stat()).size;
    handle = opened;
    return opened;
  }

  async function rotate(): Promise<void> {
    await handle?.close();
    handle = null;
    await rm(`${filePath}.${maxFiles}`, { force: true });
    for (let i = maxFiles - 1; i >= 1; i -= 1) {
      await renameIfExists(`${filePath}.${i}`, `${filePath}.${i + 1}`);
    }
    await renameIfExists(filePath, `${filePath}.1`);
  }

  async function drain(): Promise<void> {
    while (queue.length > 0) {
      const batch = queue.join("");
      queue = [];
      try {
        const bytes = Buffer.byteLength(batch);
        let target = handle ?? (await openHandle());
        if (size > 0 && size + bytes > maxBytes) {
          await rotate();
          target = await openHandle();
        }
        await target.write(batch);
        size += bytes;
      } catch {
        failedBatches += 1;
      }
    }
  }

  function kick(): Promise<void> {
    draining ??= drain().finally(() => {
      draining = null;
    });
    return draining;
  }

  return {
    write(record) {
      if (closed) return;
      queue.push(formatJsonLine(record));
      void kick();
    },
    async flush() {
      while (draining || queue.length > 0) await kick();
    },
    async close() {
      await this.flush();
      closed = true;
      await handle?.close();
      handle = null;
    },
    get failedBatches() {
      return failedBatches;
    },
  };
}

async function renameIfExists(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
  }
}
