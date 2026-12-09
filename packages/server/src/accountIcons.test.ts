import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createAccountIcons } from "./accountIcons.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

async function setup() {
  const dataDir = await mkdtemp(path.join(tmpdir(), "cf-icons-"));
  return { dataDir, icons: createAccountIcons({ dataDir }) };
}

describe("account icons (decision 251)", () => {
  it("keeps an image in the data folder under the name of its own SHA-256", async () => {
    const { dataDir, icons } = await setup();
    const saved = await icons.save(PNG);
    expect(saved).toEqual({ file: expect.stringMatching(/^[0-9a-f]{64}\.png$/) });
    if (!("file" in saved)) throw new Error("not saved");
    expect(await readFile(path.join(dataDir, "account-icons", saved.file))).toEqual(PNG);
    // The same picture again is the same file.
    expect(await icons.save(PNG)).toEqual(saved);
  });

  it("refuses what is not a PNG, JPEG, WebP or GIF, and anything too large", async () => {
    const { icons } = await setup();
    expect(await icons.save(Buffer.from('<svg onload="x"></svg>'))).toEqual({
      code: "attachment_type_unsupported",
    });
    expect(await icons.save(Buffer.concat([PNG, Buffer.alloc(300 * 1024)]))).toEqual({
      code: "payload_too_large",
    });
  });

  it("finds only a stored file by its exact name", async () => {
    const { icons } = await setup();
    const saved = await icons.save(PNG);
    if (!("file" in saved)) throw new Error("not saved");
    expect(await icons.open(saved.file)).toMatchObject({ type: "image/png" });
    expect(await icons.open("../codeforge.db")).toBeNull();
    expect(await icons.open(`${"b".repeat(64)}.png`)).toBeNull();
  });

  it("deletes the files no account uses", async () => {
    const { dataDir, icons } = await setup();
    const kept = await icons.save(PNG);
    const gone = await icons.save(Buffer.concat([PNG, Buffer.from([9])]));
    if (!("file" in kept) || !("file" in gone)) throw new Error("not saved");
    await icons.prune(new Set([kept.file]));
    expect(await readdir(path.join(dataDir, "account-icons"))).toEqual([kept.file]);
  });
});
