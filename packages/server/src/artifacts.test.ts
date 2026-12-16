import type { ArtifactId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { type ArtifactItem, artifactsOf, nextVersion } from "./artifacts.ts";

const A = "art_01a27dc8-9ea4-70ba-9d09-027b21d08c97" as ArtifactId;
const B = "art_01a27dc8-9ea4-70ba-9d09-027b21d08c98" as ArtifactId;
const item = (artifact: string, version: number, rolledBack = false): ArtifactItem => ({
  payload: JSON.stringify({
    artifact,
    version,
    format: "csv",
    title: `v${version}`,
    page: String(version).repeat(64),
    bytes: 1,
  }),
  at: version,
  rolledBack,
});

describe("a thread's artifacts (decision 360)", () => {
  it("gathers versions, named as the latest is, in the order the artifacts were made", () => {
    const views = artifactsOf([item(A, 1), item(B, 1), item(A, 2)]);
    expect(views.map((v) => [v.id, v.title, v.versions.map((x) => x.version)])).toEqual([
      [A, "v2", [1, 2]],
      [B, "v1", [1]],
    ]);
  });

  it("leaves out what was rolled back, and never gives its number again", () => {
    const items = [item(A, 1), item(A, 2, true), item(B, 1, true)];
    expect(artifactsOf(items)).toMatchObject([{ id: A, title: "v1", versions: [{ version: 1 }] }]);
    expect(nextVersion(items, A)).toBe(3);
  });

  it("passes over a record that does not parse", () => {
    expect(artifactsOf([{ payload: "{", at: 0, rolledBack: false }, item("art_x", 1)])).toEqual([]);
  });
});
