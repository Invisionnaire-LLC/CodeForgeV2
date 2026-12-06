import { describe, expect, it } from "vitest";
import { format, t } from "./t.ts";

describe("t", () => {
  it("returns the catalog text", () => {
    expect(t("app.title")).toBe("CodeForge");
  });

  it("fills placeholders and leaves missing ones visible", () => {
    expect(t("git.branch", { branch: "main" })).toBe("Branch main");
    expect(t("git.branch", {})).toBe("Branch {branch}");
  });
});

describe("compactCount", () => {
  it("formats counts as 999, 1.2k, 12k, 1.2m", async () => {
    const { compactCount } = await import("./t.ts");
    expect([999, 1200, 1000, 12_400, 999_000, 1_200_000].map(compactCount)).toEqual([
      "999",
      "1.2k",
      "1k",
      "12k",
      "999k",
      "1.2m",
    ]);
  });
});

describe("plurals (10, i18n)", () => {
  it("picks the plural form and puts the number in", () => {
    expect(t("diff.commentCount", { count: 1 })).toBe("1 review comment on this file");
    expect(t("diff.commentCount", { count: 3 })).toBe("3 review comments on this file");
    expect(format("{n, plural, =0 {none} one {# item} other {# items}} left", { n: 0 })).toBe(
      "none left",
    );
    expect(format("{n, plural, one {# item} other {# items}}", {})).toBe(
      "{n, plural, one {# item} other {# items}}",
    );
  });
});
