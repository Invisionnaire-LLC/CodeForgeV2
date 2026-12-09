import { describe, expect, it } from "vitest";
import { defaultAccount } from "./newThreadAccount.ts";

const account = (
  id: string,
  kind = "claude",
  over: { enabled?: boolean; available?: boolean } = {},
) => ({
  id,
  kind,
  enabled: true,
  available: true,
  ...over,
});

describe("defaultAccount", () => {
  const instances = [account("codex", "codex"), account("work"), account("personal")];

  it("takes the project's default, then the server's, then the open thread's", () => {
    expect(defaultAccount({ project: "work", server: "personal", open: "codex", instances })).toBe(
      "work",
    );
    expect(defaultAccount({ project: null, server: "personal", open: "codex", instances })).toBe(
      "personal",
    );
    expect(defaultAccount({ project: null, server: null, open: "codex", instances })).toBe("codex");
  });

  it("skips an account that is off or unavailable", () => {
    const off = [account("codex", "codex"), account("work", "claude", { enabled: false })];
    expect(defaultAccount({ project: "work", server: null, open: "codex", instances: off })).toBe(
      "codex",
    );
    const gone = [account("codex", "codex"), account("work", "claude", { available: false })];
    expect(defaultAccount({ project: null, server: "work", open: null, instances: gone })).toBe(
      "codex",
    );
  });

  it("falls back on the server's own choice: Claude, then Codex, then any", () => {
    expect(defaultAccount({ project: null, server: null, open: null, instances })).toBe("work");
    expect(
      defaultAccount({
        project: null,
        server: null,
        open: null,
        instances: [account("acp", "acp:opencode"), account("codex", "codex")],
      }),
    ).toBe("codex");
    expect(
      defaultAccount({
        project: null,
        server: null,
        open: null,
        instances: [account("acp", "acp:x")],
      }),
    ).toBe("acp");
    expect(defaultAccount({ project: null, server: null, open: null, instances: [] })).toBeNull();
  });
});
