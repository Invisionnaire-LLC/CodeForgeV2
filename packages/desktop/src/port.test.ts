import { createServer } from "node:net";
import { describe, expect, it } from "vitest";
import { loopbackPort } from "./port.ts";

describe("the local server's port (decision 367)", () => {
  it("keeps the port it was given while that port is free", async () => {
    const first = await loopbackPort(undefined);
    expect(first).toBeGreaterThan(0);
    expect(await loopbackPort(first)).toBe(first);
  });

  it("picks another port when the kept one is taken", async () => {
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(0, "127.0.0.1", resolve));
    const address = taken.address();
    const busy = typeof address === "object" && address ? address.port : 0;
    try {
      const port = await loopbackPort(busy);
      expect(port).toBeGreaterThan(0);
      expect(port).not.toBe(busy);
    } finally {
      await new Promise((resolve) => taken.close(resolve));
    }
  });
});
