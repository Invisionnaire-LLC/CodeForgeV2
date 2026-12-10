import type { InstanceView } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { modelSwitches, withDefault } from "./accountModels.ts";

const catalog: InstanceView["catalog"] = {
  models: ["glm-5.4", "kimi-k3.1", "nova-pro"].map((id) => ({
    id,
    label: id,
    isDefault: id === "kimi-k3.1",
    efforts: [],
    defaultEffort: null,
  })),
  agentModes: [],
  defaultAgentMode: null,
  source: "account",
  updatedAt: 1,
};

describe("an account's model switches (decision 277)", () => {
  it("shows each model on unless switched off, and counts them", () => {
    const { rows, on, total } = modelSwitches({ catalog, hiddenModels: ["nova-pro"] }, "");
    expect(rows.map((r) => [r.id, r.on])).toEqual([
      ["glm-5.4", true],
      ["kimi-k3.1", true],
      ["nova-pro", false],
    ]);
    expect([on, total]).toEqual([2, 3]);
  });

  it("flips one model, keeping the others as they are", () => {
    const { rows } = modelSwitches({ catalog, hiddenModels: ["nova-pro"] }, "");
    expect(rows[0]?.toggled).toEqual(["nova-pro", "glm-5.4"]);
    expect(rows[2]?.toggled).toEqual([]);
  });

  it("keeps the default on, even when its id is in the list", () => {
    const { rows, on } = modelSwitches({ catalog, hiddenModels: ["kimi-k3.1"] }, "");
    expect(rows[1]).toMatchObject({ isDefault: true, on: true });
    expect(on).toBe(3);
  });

  it("switches all but the default off, and keeps ids the gateway stopped listing", () => {
    const { allOff } = modelSwitches({ catalog, hiddenModels: ["gone-1"] }, "");
    expect(allOff).toEqual(["gone-1", "glm-5.4", "nova-pro"]);
  });

  it("filters by any part of the name, case ignored", () => {
    const { rows, total } = modelSwitches({ catalog, hiddenModels: [] }, " KIMI ");
    expect(rows.map((r) => r.id)).toEqual(["kimi-k3.1"]);
    expect(total).toBe(3);
  });

  it("makes a model the default by putting it first, and switches it back on (decision 278)", () => {
    const own = ["kimi-k3.1", "glm-5.4", "nova-pro"];
    expect(withDefault({ customModels: own, hiddenModels: [] }, "glm-5.4")).toEqual({
      customModels: ["glm-5.4", "kimi-k3.1", "nova-pro"],
    });
    expect(
      withDefault({ customModels: own, hiddenModels: ["nova-pro", "v3"] }, "nova-pro"),
    ).toEqual({ customModels: ["nova-pro", "kimi-k3.1", "glm-5.4"], hiddenModels: ["v3"] });
  });

  it("is empty for an account without a catalog", () => {
    expect(modelSwitches({ catalog: null, hiddenModels: [] }, "")).toEqual({
      rows: [],
      on: 0,
      total: 0,
      allOff: [],
    });
  });
});
