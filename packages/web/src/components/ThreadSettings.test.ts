import type { ThreadView } from "@codeforge/contracts";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useThreadSettings } from "./ThreadSettings.tsx";

const shell = {
  instances: [
    {
      id: "one",
      kind: "codex",
      label: "Work",
      speed: "fast",
      capabilities: { runtimeModes: ["supervised", "full-access"] },
      catalog: {
        models: [
          {
            id: "first",
            label: "First model",
            isDefault: true,
            efforts: ["low", "high"],
            defaultEffort: "high",
            speeds: [{ id: "fast", label: "Fast" }],
          },
          { id: "second", label: "Second model", efforts: [] },
        ],
      },
    },
  ],
};

vi.mock("../client.tsx", () => ({
  useClient: () => ({}),
  useShell: (select: (state: typeof shell) => unknown) => select(shell),
}));

function Rows({ model }: { model: string | null }) {
  const settings = useThreadSettings(
    {
      instanceId: "one",
      modelSelection: { model, effort: null },
      runtimeMode: "full-access",
    } as ThreadView,
    true,
  );
  return createElement(
    Fragment,
    null,
    settings?.header,
    createElement("textarea"),
    settings?.access,
  );
}

describe("the two composer rows", () => {
  it("keeps model settings above the message and access below, including during a run", () => {
    const [header, access] = renderToStaticMarkup(createElement(Rows, { model: "first" })).split(
      "</textarea>",
    );
    expect(header).toMatch(/aria-label="Account: Work"[^>]*disabled/);
    expect(header).toContain("Model: First model");
    expect(header).toContain("Effort: Default (high)");
    expect(header).toContain("Speed: Default (Fast)");
    expect(header).toContain(">Fast</span>");
    expect(header).not.toContain("Full access");
    expect(access).toContain("Mode: Full access");
  });

  it("offers the default model's effort when no model is chosen (decision 350)", () => {
    const html = renderToStaticMarkup(createElement(Rows, { model: null }));
    expect(html).toContain("Model: Default (First model)");
    expect(html).toContain("Effort: Default (high)");
  });

  it("omits effort and speed when the selected model has neither", () => {
    const html = renderToStaticMarkup(createElement(Rows, { model: "second" }));
    expect(html).toContain("Model: Second model");
    expect(html).not.toContain("Effort:");
    expect(html).not.toContain("Speed:");
  });
});
