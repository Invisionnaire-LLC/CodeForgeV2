import { describe, expect, it } from "vitest";
import { en } from "./en.ts";
import { es } from "./es.ts";
import { resolveLanguage } from "./locale.ts";
import { errorText, failureText, format, setCatalog, t } from "./t.ts";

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

describe("languages (M8)", () => {
  it("follows the browser's languages when asked to, else the choice, else English", () => {
    expect(resolveLanguage("system", ["es-MX", "en-US"])).toBe("es");
    expect(resolveLanguage("system", ["fr-FR", "en-GB"])).toBe("en");
    expect(resolveLanguage("system", ["de"])).toBe("en");
    expect(resolveLanguage("en", ["es-ES"])).toBe("en");
    expect(resolveLanguage("es", [])).toBe("es");
  });

  it("reads messages from the chosen catalog, with its own plural rules", () => {
    try {
      setCatalog("es", es);
      expect(t("run.showRolledBack", { count: 1 })).toBe("Mostrar 1 ejecución revertida");
      expect(t("run.showRolledBack", { count: 3 })).toBe("Mostrar 3 ejecuciones revertidas");
      // Spanish has a "many" case for millions; a message without it uses "other".
      expect(t("schedules.everyHours", { count: 1_000_000 })).toBe("Cada 1000000 horas");
      expect(errorText("offline")).toBe("Sin conexión.");
    } finally {
      setCatalog("en", en);
    }
    expect(t("error.offline")).toBe("Not connected.");
  });
});

describe("a failed run's reason (decision 352)", () => {
  it("shows the message of an internal error, and the code's own text for the others", () => {
    expect(failureText({ code: "internal", message: "resume refused" })).toBe(
      "Something went wrong: resume refused",
    );
    expect(failureText({ code: "internal", message: "" })).toBe("Something went wrong.");
    expect(failureText({ code: "cancelled", message: "x" })).toBe("Stopped.");
  });
});
