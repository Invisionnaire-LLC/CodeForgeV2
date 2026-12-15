import type { InstanceView } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { defaultModelLabel, pickerModels } from "./pickerModels.ts";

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

describe("the models a picker offers (decision 295)", () => {
  it("leaves out the models switched off", () => {
    const ids = pickerModels({ catalog, hiddenModels: ["nova-pro"] }, null).map((m) => m.id);
    expect(ids).toEqual(["glm-5.4", "kimi-k3.1"]);
  });

  it("keeps the model already chosen, even when it is switched off", () => {
    const ids = pickerModels({ catalog, hiddenModels: ["nova-pro"] }, "nova-pro").map((m) => m.id);
    expect(ids).toEqual(["glm-5.4", "kimi-k3.1", "nova-pro"]);
  });

  it("offers nothing for an account without a catalog", () => {
    expect(pickerModels({ catalog: null, hiddenModels: [] }, null)).toEqual([]);
    expect(pickerModels(undefined, null)).toEqual([]);
  });

  it("names the model Default runs, where the catalog marks one (decision 342)", () => {
    expect(defaultModelLabel(catalog)).toBe("Default (kimi-k3.1)");
    expect(defaultModelLabel(null)).toBe("Default");
  });
});
