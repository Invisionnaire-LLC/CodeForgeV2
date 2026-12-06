import { ClientCommand } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

describe("built-in preview (M8)", () => {
  it("stores the thread's preview page; only http(s) addresses are accepted", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    const set = (url: string | null) =>
      h.client({ type: "thread.setPreview", payload: { threadId, url } });
    expect(set("http://localhost:5173/app").status).toBe("accepted");
    expect(h.store.read.thread(threadId)?.previewUrl).toBe("http://localhost:5173/app");
    // Anything else is refused where a connection parses the command.
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "localhost:3000", "http://"]) {
      const parsed = ClientCommand.safeParse({
        type: "thread.setPreview",
        payload: { threadId, url: bad },
      });
      expect(parsed.success).toBe(false);
    }
    expect(h.store.read.thread(threadId)?.previewUrl).toBe("http://localhost:5173/app");
    expect(set(null).status).toBe("accepted");
    expect(h.store.read.thread(threadId)?.previewUrl).toBeNull();
  });
});
