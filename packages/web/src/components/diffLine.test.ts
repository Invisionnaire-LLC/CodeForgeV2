import { describe, expect, it } from "vitest";
import { diffLineKinds } from "./diffLine.ts";

describe("diffLineKinds", () => {
  it("keeps the two file lines and hunk headers quiet", () => {
    expect(diffLineKinds("--- a/readme.md\n+++ b/readme.md\n@@ -1 +1,2 @@\n hi\n+hello")).toEqual([
      "meta",
      "meta",
      "meta",
      "same",
      "add",
    ]);
  });

  it("colours added and removed lines", () => {
    expect(diffLineKinds("-hi\n+hi\n+hello\n")).toEqual(["del", "add", "add", "same"]);
  });

  it("treats a removed line that starts with dashes as removed when there are no file lines", () => {
    expect(diffLineKinds("--- old rule\n kept")).toEqual(["del", "same"]);
  });
});
