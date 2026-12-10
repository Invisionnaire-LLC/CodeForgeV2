import { describe, expect, it } from "vitest";
import { editVariable, variableEntries, variableRows } from "./accountVariables.ts";

describe("account variables (decision 274)", () => {
  const rows = () =>
    variableRows([
      { name: "ANTHROPIC_AUTH_TOKEN", value: null, secret: true },
      { name: "ANTHROPIC_BASE_URL", value: "http://127.0.0.1:4401", secret: false },
    ]);

  it("sends a stored secret left empty as null, so the server keeps it", () => {
    expect(variableEntries(rows())).toEqual([
      { name: "ANTHROPIC_AUTH_TOKEN", value: null, secret: true },
      { name: "ANTHROPIC_BASE_URL", value: "http://127.0.0.1:4401", secret: false },
    ]);
  });

  it("sends a secret typed again, and leaves out blank rows", () => {
    const [token, base] = rows();
    if (!token || !base) throw new Error("two rows");
    const typed = editVariable(token, { value: "sk-new" });
    expect(variableEntries([typed, base, { ...base, key: 99, name: " ", value: "" }])).toEqual([
      { name: "ANTHROPIC_AUTH_TOKEN", value: "sk-new", secret: true },
      { name: "ANTHROPIC_BASE_URL", value: "http://127.0.0.1:4401", secret: false },
    ]);
  });

  it("forgets the stored value when a secret is renamed or made plain", () => {
    const [token] = rows();
    if (!token) throw new Error("a row");
    expect(editVariable(token, { name: "OPENAI_API_KEY" }).stored).toBe(false);
    expect(editVariable(token, { secret: false }).stored).toBe(false);
    expect(editVariable(token, { value: "" }).stored).toBe(true);
  });
});
