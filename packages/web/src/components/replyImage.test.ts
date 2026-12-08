import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { imageSource } from "./imageSource.ts";
import { Markdown } from "./Markdown.tsx";

const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe("images in replies (decision 237)", () => {
  it("takes a path or a file URL as a file on the server's computer", () => {
    expect(imageSource("shots/home.png")).toEqual({ kind: "local", path: "shots/home.png" });
    expect(imageSource("./my%20shot.png")).toEqual({ kind: "local", path: "./my shot.png" });
    expect(imageSource("/tmp/screen.png")).toEqual({ kind: "local", path: "/tmp/screen.png" });
    expect(imageSource("C:\\Users\\me\\shot.png")).toEqual({
      kind: "local",
      path: "C:\\Users\\me\\shot.png",
    });
    expect(imageSource("file:///tmp/my%20shot.png")).toEqual({
      kind: "local",
      path: "file:///tmp/my%20shot.png",
    });
    expect(imageSource("C:%5Cshots%5Ca.png")).toEqual({ kind: "local", path: "C:\\shots\\a.png" });
    // A stray percent sign is part of the name, not an encoding.
    expect(imageSource("100%.png")).toEqual({ kind: "local", path: "100%.png" });
  });

  it("takes a web address as remote, and anything else as nothing to show", () => {
    expect(imageSource("https://example.com/a.png")).toEqual({
      kind: "remote",
      url: "https://example.com/a.png",
    });
    expect(imageSource("HTTP://example.com/a.png").kind).toBe("remote");
    for (const src of [
      "",
      "data:image/png;base64,AAAA",
      "javascript:alert(1)",
      "//example.com/a",
    ]) {
      expect(imageSource(src), src).toEqual({ kind: "none" });
    }
  });

  it("never loads a remote image: it is a link that opens outside the app", () => {
    const html = render("![Logo](https://example.com/logo.png)");
    expect(html).not.toContain("<img");
    expect(html).toContain(
      '<a href="https://example.com/logo.png" target="_blank" rel="noopener noreferrer">Logo</a>',
    );
  });

  it("shows a local image's description until its address is known, and never its raw path as a source", () => {
    const html = render("![Home page](shots/home.png)");
    expect(html).not.toContain("<img");
    expect(html).toContain("Home page");
    // With no description the path stands in, file URLs and Windows paths included.
    expect(render("![](file:///tmp/a.png)")).toContain("file:///tmp/a.png");
    expect(render("![](<C:\\shots\\a.png>)")).toContain("C:\\shots\\a.png");
  });

  it("shows nothing loadable for a script or data address", () => {
    const html = render("![x](javascript:alert(1)) ![y](data:image/png;base64,AAAA)");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("data:");
  });
});
