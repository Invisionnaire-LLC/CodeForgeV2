import { existsSync } from "node:fs";
import { mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { createFakeClock, createIdGenerator, noopLogger } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAttachments } from "./attachments.ts";
import { migrate } from "./db/migrations.ts";

const DAY = 24 * 60 * 60_000;

function request(body: string): IncomingMessage {
  const stream = Readable.from([Buffer.from(body)]) as unknown as IncomingMessage;
  stream.headers = { "content-length": String(Buffer.byteLength(body)) };
  return stream;
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "codeforge-sweep-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("attachment sweep", () => {
  it("removes uploads no message used after a day, keeping files a sent message shares", async () => {
    const db = new DatabaseSync(":memory:");
    await migrate(db);
    const clock = createFakeClock();
    const attachments = createAttachments({
      db,
      dataDir: dir,
      clock,
      ids: createIdGenerator(clock),
      logger: noopLogger,
    });
    const input = { mime: "text/plain", deviceId: "dev" };
    const sent = await attachments.upload(request("shared"), { ...input, name: "a.txt" });
    const twin = await attachments.upload(request("shared"), { ...input, name: "b.txt" });
    const alone = await attachments.upload(request("alone"), { ...input, name: "c.txt" });
    const pathOf = (id: string) =>
      (db.prepare("SELECT path FROM attachments WHERE id = ?").get(id) as { path: string }).path;
    const shared = pathOf(sent.id);
    const lonely = pathOf(alone.id);
    expect(pathOf(twin.id)).toBe(shared);
    db.prepare("UPDATE attachments SET message_id = 'msg_1' WHERE id = ?").run(sent.id);
    // A half-written upload left by a crash.
    const crashed = path.join(dir, "attachments", "incoming", "deadbeef");
    await writeFile(crashed, "partial");
    const old = new Date(clock.now() - 2 * DAY);
    await utimes(crashed, old, old);

    // Not yet a day old: nothing goes.
    expect(await attachments.sweep()).toBe(0);
    expect(existsSync(lonely)).toBe(true);

    clock.advance(DAY + 1);
    expect(await attachments.sweep()).toBe(1);
    expect(existsSync(lonely)).toBe(false);
    // The twin's row is gone, but its file is the sent message's too.
    expect(existsSync(shared)).toBe(true);
    expect(attachments.signedUrl(twin.id)).toBeNull();
    expect(attachments.signedUrl(sent.id)).not.toBeNull();
    expect(existsSync(crashed)).toBe(false);
    db.close();
  });
});
