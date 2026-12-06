import { describe, expect, it } from "vitest";
import { t } from "./t.ts";

describe("t", () => {
  it("returns the catalog text", () => {
    expect(t("app.title")).toBe("CodeForge");
  });

  it("fills placeholders and leaves missing ones visible", () => {
    expect(t("app.protocol", { version: 3 })).toBe("Protocol version 3");
    expect(t("app.protocol", {})).toBe("Protocol version {version}");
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
