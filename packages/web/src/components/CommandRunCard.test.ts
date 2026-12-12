import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CommandRunCard } from "./CommandRunCard.tsx";

const render = (run: { command: string; exitCode: number | null; output: string }) =>
  renderToStaticMarkup(createElement(CommandRunCard, { run }));

describe("a Run button's result in the thread (decision 308)", () => {
  it("shows the command, how it ended, and short output open", () => {
    const html = render({ command: "free -h", exitCode: 0, output: "Mem: 16Gi" });
    expect(html).toContain("free -h");
    expect(html).toContain("Exit 0");
    expect(html).toContain('open=""');
    expect(html).toContain("Mem: 16Gi");
  });

  it("closes long output, and marks a failure or a stop", () => {
    const long = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const failed = render({ command: "make", exitCode: 2, output: long });
    expect(failed).toContain("Exit 2");
    expect(failed).toContain("20 lines of output");
    expect(failed).not.toContain('open=""');
    expect(render({ command: "sleep 9", exitCode: null, output: "" })).toContain("Stopped");
    expect(render({ command: "true", exitCode: 0, output: "" })).toContain("No output");
  });
});
