import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFakeClock } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatPretty } from "./consoleSink.ts";
import { createLogger, type LogRecord } from "./logger.ts";
import { REDACTED, redact } from "./redact.ts";
import { createRotatingFileSink } from "./rotatingFile.ts";

function memorySink() {
  const records: LogRecord[] = [];
  return { records, sink: (record: LogRecord) => records.push(record) };
}

describe("createLogger", () => {
  it("drops records below the level and keeps the rest", () => {
    const { records, sink } = memorySink();
    const log = createLogger({ level: "info", clock: createFakeClock(5), sinks: [sink] });
    log.debug("hidden");
    log.info("shown", { n: 1 });
    log.error("bad");
    expect(records.map((r) => [r.level, r.msg])).toEqual([
      ["info", "shown"],
      ["error", "bad"],
    ]);
    expect(records[0]).toMatchObject({ time: 5, fields: { n: 1 } });
  });

  it("carries correlation fields through child loggers", () => {
    const { records, sink } = memorySink();
    const log = createLogger({ level: "debug", clock: createFakeClock(), sinks: [sink] });
    log.child({ threadId: "thr_1" }).child({ runId: "run_1" }).info("x", { extra: true });
    expect(records[0]?.fields).toEqual({ threadId: "thr_1", runId: "run_1", extra: true });
  });

  it("redacts credential-like fields before any sink sees them", () => {
    const { records, sink } = memorySink();
    const log = createLogger({ level: "debug", clock: createFakeClock(), sinks: [sink] });
    log.info("pairing", { deviceToken: "abc", nested: { Authorization: "Bearer x", ok: 1 } });
    expect(records[0]?.fields).toEqual({
      deviceToken: REDACTED,
      nested: { Authorization: REDACTED, ok: 1 },
    });
  });
});

describe("redact", () => {
  it("serializes errors and bounds depth", () => {
    const error = redact(new Error("boom")) as { message: string };
    expect(error.message).toBe("boom");
    let deep: unknown = "leaf";
    for (let i = 0; i < 10; i += 1) deep = { child: deep };
    expect(JSON.stringify(redact(deep))).toContain("[truncated]");
  });
});

describe("formatPretty", () => {
  it("renders a single readable line", () => {
    const line = formatPretty({ time: 0, level: "warn", msg: "slow", fields: { ms: 12 } });
    expect(line).toBe("00:00:00.000 WARN  slow ms=12");
  });
});

describe("createRotatingFileSink", () => {
  let dir: string;
  const record = (msg: string): LogRecord => ({ time: 0, level: "info", msg, fields: {} });

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "codeforge-log-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("appends JSON lines in order", async () => {
    const filePath = path.join(dir, "logs", "server.log");
    const sink = createRotatingFileSink({ filePath, maxBytes: 1_000_000, maxFiles: 3 });
    for (let i = 0; i < 50; i += 1) sink.write(record(`m${i}`));
    await sink.close();
    const lines = (await readFile(filePath, "utf8")).trim().split("\n");
    expect(lines.map((l) => JSON.parse(l).msg)).toEqual(
      Array.from({ length: 50 }, (_, i) => `m${i}`),
    );
    expect(sink.failedBatches).toBe(0);
  });

  it("rotates by size and keeps at most maxFiles old files", async () => {
    const filePath = path.join(dir, "server.log");
    const sink = createRotatingFileSink({ filePath, maxBytes: 200, maxFiles: 2 });
    for (let i = 0; i < 40; i += 1) {
      sink.write(record(`message-${i}`));
      await sink.flush();
    }
    await sink.close();
    const files = (await readdir(dir)).sort();
    expect(files).toEqual(["server.log", "server.log.1", "server.log.2"]);
    const newest = (await readFile(filePath, "utf8")).trim().split("\n");
    expect(JSON.parse(newest.at(-1) ?? "{}").msg).toBe("message-39");
    for (const file of files) {
      const { size } = await stat(path.join(dir, file));
      expect(size).toBeLessThanOrEqual(200);
    }
  });

  it("ignores writes after close", async () => {
    const filePath = path.join(dir, "server.log");
    const sink = createRotatingFileSink({ filePath, maxBytes: 1000, maxFiles: 1 });
    sink.write(record("before"));
    await sink.close();
    sink.write(record("after"));
    await sink.flush();
    expect(await readFile(filePath, "utf8")).not.toContain("after");
  });
});
