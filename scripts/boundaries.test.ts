import { describe, expect, it } from "vitest";
import { checkImport, checkManifest, extractImports, findUiLiterals } from "./boundaries.ts";
import { checkCatalog, checkTranslation } from "./i18n.ts";

const builtins = new Set(["fs", "child_process", "net", "path"]);

describe("checkManifest", () => {
  it("accepts allowed workspace dependencies", () => {
    expect(
      checkManifest("shared", {
        name: "@codeforge/shared",
        dependencies: { "@codeforge/contracts": "workspace:*", zod: "^4" },
      }),
    ).toEqual([]);
  });

  it("rejects a dependency against the direction", () => {
    const result = checkManifest("core", {
      name: "@codeforge/core",
      devDependencies: { "@codeforge/server": "workspace:*" },
    });
    expect(result.map((v) => v.message)).toEqual(["may not depend on @codeforge/server"]);
  });

  it("rejects unknown packages and wrong names", () => {
    expect(checkManifest("mystery", { name: "@codeforge/mystery" })).toHaveLength(1);
    expect(checkManifest("web", { name: "web" })[0]?.message).toContain("@codeforge/web");
  });
});

describe("extractImports", () => {
  it("finds static, side-effect, re-export, multi-line and dynamic imports", () => {
    const source = `
      import { a } from "./a.ts";
      import type { B } from '@codeforge/contracts';
      import {
        c,
        d,
      } from "node:fs";
      import "./side-effect.ts";
      export * from "./re.ts";
      const lazy = await import("child_process");
    `;
    expect(extractImports(source)).toEqual([
      "./a.ts",
      "@codeforge/contracts",
      "node:fs",
      "./side-effect.ts",
      "./re.ts",
      "child_process",
    ]);
  });
});

describe("checkImport", () => {
  it("keeps classic zod out of code the web client bundles", () => {
    expect(checkImport("contracts", "src/a.ts", "zod", builtins)?.message).toContain("zod/mini");
    expect(checkImport("web", "src/a.ts", "zod/v4", builtins)).not.toBeNull();
    expect(checkImport("contracts", "src/a.ts", "zod/mini", builtins)).toBeNull();
    expect(checkImport("server", "src/a.ts", "zod", builtins)).toBeNull();
  });

  it("rejects web importing core", () => {
    expect(checkImport("web", "src/a.ts", "@codeforge/core", builtins)?.message).toBe(
      "may not import @codeforge/core",
    );
  });

  it("rejects core importing server", () => {
    expect(checkImport("core", "src/a.ts", "@codeforge/server/sub", builtins)).not.toBeNull();
  });

  it("rejects Node built-ins in pure packages, with or without the prefix", () => {
    expect(checkImport("core", "src/a.ts", "node:fs", builtins)).not.toBeNull();
    expect(checkImport("core", "src/a.ts", "child_process", builtins)).not.toBeNull();
    expect(checkImport("contracts", "src/a.ts", "fs/promises", builtins)).not.toBeNull();
  });

  it("allows Node built-ins in the server", () => {
    expect(checkImport("server", "src/a.ts", "node:fs", builtins)).toBeNull();
  });

  it("rejects relative imports that leave the package", () => {
    expect(checkImport("core", "src/x/a.ts", "../../../server/src/b.ts", builtins)).not.toBeNull();
    expect(checkImport("core", "src/x/a.ts", "../b.ts", builtins)).toBeNull();
  });

  it("allows third-party packages", () => {
    expect(checkImport("core", "src/a.ts", "zod/mini", builtins)).toBeNull();
  });
});

describe("findUiLiterals (12, rule 4)", () => {
  it("flags words written into markup, not symbols, generics, comparisons or code", () => {
    const source = [
      '<button title="Close panel">×</button>',
      "<span>Saved</span>",
      "<p>",
      "  Something went wrong here",
      "</p>",
      "const x = (await f()) as Promise<{ a: string }> | null;",
      "if (a > b.length && c < d) return;",
      "  ThreadView as Thread,",
      '<span aria-label={t("x")}>{t("y")}</span>',
      "<span>bin</span> // i18n-ignore",
    ].join("\n");
    expect(findUiLiterals(source).map((f) => [f.line, f.text])).toEqual([
      [1, "Close panel"],
      [2, "Saved"],
      [4, "Something went wrong here"],
    ]);
  });
});

describe("checkCatalog (12, i18n completeness)", () => {
  it("finds keys the server sends that the catalog lacks, unused keys, and plurals without other", () => {
    const catalog = {
      "run.completed": "Completed",
      "run.failed": "Failed",
      "notice.ok": "Fine",
      "old.key": "Nobody uses this",
      "count.items": "{n, plural, one {# item}}",
    };
    const report = checkCatalog(catalog, [
      {
        path: "web/a.tsx",
        // biome-ignore lint/suspicious/noTemplateCurlyInString: source text, not a template
        source: 'const s = t(`run.${status}`); t("count.items");',
        sendsKeys: false,
      },
      {
        path: "core/b.ts",
        source: 'notice({ textKey: "notice.ok" }); notice({ textKey: "notice.gone" });',
        sendsKeys: true,
      },
    ]);
    expect(report.missing).toEqual([{ key: "notice.gone", where: "core/b.ts" }]);
    expect(report.unused).toEqual(["old.key"]);
    expect(report.badPlurals).toEqual(["count.items"]);
  });
});

describe("checkTranslation (M8, more languages)", () => {
  it("finds missing and extra keys, changed placeholders and plurals, and plurals without other", () => {
    const en = {
      "a.hello": "Hello {name}",
      "a.count": "{count, plural, one {# file} other {# files}}",
      "a.plain": "Plain",
      "a.gone": "Only in English",
      "a.two": "{x} and {y}",
    };
    const report = checkTranslation(en, {
      "a.hello": "Hola {nombre}",
      "a.count": "{count, plural, one {# archivo}}",
      "a.plain": "Simple",
      "a.two": "{y} y {x}",
      "a.new": "Extra",
    });
    expect(report.missing).toEqual(["a.gone"]);
    expect(report.extra).toEqual(["a.new"]);
    expect(report.mismatched.map((m) => m.key)).toEqual(["a.hello"]);
    expect(report.badPlurals).toEqual(["a.count"]);
    // A plural that became plain text loses the plural, though the name is still there.
    const flat = checkTranslation(en, { ...en, "a.count": "{count} archivos" });
    expect(flat.mismatched.map((m) => m.key)).toEqual(["a.count"]);
  });
});
