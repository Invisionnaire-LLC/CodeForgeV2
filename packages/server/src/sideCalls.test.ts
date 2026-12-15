import { DatabaseSync } from "node:sqlite";
import type { ThreadId } from "@codeforge/contracts";
import { cleanCommitMessage, cleanTitle, retitlePrompt } from "@codeforge/core";
import { describe, expect, it } from "vitest";
import { migrate } from "./db/migrations.ts";
import { createSettings } from "./settings.ts";
import { createHarness } from "./testing/harness.ts";

type Harness = Awaited<ReturnType<typeof createHarness>>;
const titleOf = (h: Harness, threadId: ThreadId) => h.engine.read.thread(threadId)?.title;

describe("thread titles (S10, 05 rule 20)", () => {
  it("names the thread from the first message at once, then takes the provider's title", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    expect(titleOf(h, threadId)).toBe("New thread");
    h.send(threadId, "## remember the **blue** door, please\nand more detail");
    // Right away, before any job ran: the first line, without markdown.
    expect(titleOf(h, threadId)).toBe("remember the blue door, please");
    await h.settle();
    expect(titleOf(h, threadId)).toBe("Remember The Blue Door Please And");
    expect(h.engine.read.thread(threadId)?.titleSource).toBe("auto");
    // Later messages leave the title alone.
    h.send(threadId, "something else entirely");
    await h.settle();
    expect(titleOf(h, threadId)).toBe("Remember The Blue Door Please And");
  });

  it("never replaces a title the user chose, even one set while the title was being made", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "fix the login bug");
    h.client({ type: "thread.rename", payload: { threadId, title: "Auth work" } });
    await h.settle();
    expect(titleOf(h, threadId)).toBe("Auth work");
    expect(h.engine.read.thread(threadId)?.titleSource).toBe("user");
  });

  it("keeps the message's title when generation is off, and skips commands", async () => {
    const h = await createHarness({ titleGeneration: false });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    expect(titleOf(h, threadId)).toBe("New thread");
    await h.settle();
    h.send(threadId, `${"a".repeat(30)} ${"b".repeat(40)}`);
    await h.settle();
    expect(titleOf(h, threadId)).toBe(`${"a".repeat(30)}…`);
  });

  it("cleans a model's reply into a title or a commit message", () => {
    expect(cleanTitle('Title: "Fix the login flow."\nextra')).toBe("Fix the login flow");
    expect(cleanTitle("   \n")).toBeNull();
    expect(cleanCommitMessage("```\nFix login\n\nBody\n```")).toBe("Fix login\n\nBody");
  });
});

describe("a new title on request (decision 349)", () => {
  it("names the thread from the whole conversation, over a name the user gave it", async () => {
    const h = await createHarness({ titleGeneration: false });
    const threadId = await h.thread(await h.project());
    const services = h.services();
    await expect(services.call("thread.regenerateTitle", { threadId })).rejects.toMatchObject({
      code: "validation_failed",
    });
    h.send(threadId, "fix the login bug");
    await h.settle();
    h.send(threadId, "move on to the billing page");
    await h.settle();
    h.client({ type: "thread.rename", payload: { threadId, title: "Old name" } });
    await services.call("thread.regenerateTitle", { threadId });
    expect(titleOf(h, threadId)).toMatch(/^Move On To The Billing Page/);
  });

  it("keeps a name given while the agent was thinking", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "fix the login bug");
    await h.settle();
    const asked = h.services().call("thread.regenerateTitle", { threadId });
    h.client({ type: "thread.rename", payload: { threadId, title: "Mine" } });
    await asked;
    expect(titleOf(h, threadId)).toBe("Mine");
  });

  it("keeps the first message and the latest ones of a long thread, in order and bounded", () => {
    const history = Array.from({ length: 200 }, (_, i) => ({
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `m${i}. ${"x".repeat(900)}`,
    }));
    const prompt = retitlePrompt("Old", history);
    expect(prompt.length).toBeLessThan(12_000);
    expect(prompt.indexOf("m0.")).toBeGreaterThan(0);
    expect(prompt.indexOf("m198.")).toBeGreaterThan(prompt.indexOf("m0."));
    expect(prompt).toContain("Assistant: m199.");
    expect(prompt).not.toContain("m50.");
  });
});

describe("project names (decision 349)", () => {
  it("renames a project and leaves its folder alone", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    const before = h.engine.read.project(projectId)?.rootPath;
    h.client({ type: "project.rename", payload: { projectId, name: "Atlas" } });
    expect(h.engine.read.project(projectId)).toMatchObject({ name: "Atlas", rootPath: before });
  });
});

describe("settings (14)", () => {
  it("stores changed keys over the defaults and refuses unknown keys and bad values whole", async () => {
    const db = new DatabaseSync(":memory:");
    await migrate(db);
    const settings = createSettings(db);
    expect(settings.get().titleGeneration).toBe(true);
    expect(settings.set({ titleGeneration: false }).titleGeneration).toBe(false);
    expect(() => settings.set({ commitMessageGeneration: false, nope: 1 })).toThrow(
      expect.objectContaining({ code: "setting_unknown" }),
    );
    expect(() => settings.set({ port: "eighty" })).toThrow(
      expect.objectContaining({ code: "setting_invalid" }),
    );
    // Nothing from a refused call was kept.
    expect(createSettings(db).get()).toMatchObject({
      titleGeneration: false,
      commitMessageGeneration: true,
      port: 4319,
    });
    db.close();
  });
});
