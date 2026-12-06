import { describe, expect, it } from "vitest";
import { serveUrlFrom } from "./remoteAccess.ts";

describe("Tailscale Serve status (M8)", () => {
  const web = (proxy: string, hostPort = "box.tail1234.ts.net:443") => ({
    Web: { [hostPort]: { Handlers: { "/": { Proxy: proxy } } } },
  });

  it("finds the tailnet address that forwards to this port on loopback", () => {
    expect(serveUrlFrom(web("http://127.0.0.1:4319"), 4319)).toBe("https://box.tail1234.ts.net");
    expect(serveUrlFrom(web("http://localhost:4319"), 4319)).toBe("https://box.tail1234.ts.net");
    // A TLS server behind Serve, and a port other than 443.
    expect(serveUrlFrom(web("https+insecure://127.0.0.1:4319", "box.ts.net:8443"), 4319)).toBe(
      "https://box.ts.net:8443",
    );
  });

  it("ignores other ports, other hosts and what is not a proxy", () => {
    expect(serveUrlFrom(web("http://127.0.0.1:3000"), 4319)).toBeNull();
    expect(serveUrlFrom(web("http://192.168.1.5:4319"), 4319)).toBeNull();
    expect(
      serveUrlFrom({ Web: { "a:443": { Handlers: { "/": { Path: "/srv" } } } } }, 4319),
    ).toBeNull();
    expect(serveUrlFrom({}, 4319)).toBeNull();
  });
});
