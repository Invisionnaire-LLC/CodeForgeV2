import { createServer } from "node:net";

/**
 * A loopback port for the local server: `preferred` when it is free, otherwise one the system
 * picks. The app keeps the answer and asks for it again next launch, so the page's origin, and
 * with it the browser storage that holds this device's choices (folded projects, the rail, hidden
 * sides), stays the same from one launch to the next.
 */
export function loopbackPort(preferred: number | undefined): Promise<number> {
  const tryPort = (port: number) =>
    new Promise<number | null>((resolve) => {
      const probe = createServer();
      probe.once("error", () => resolve(null));
      probe.listen(port, "127.0.0.1", () => {
        const address = probe.address();
        const bound = typeof address === "object" && address ? address.port : null;
        probe.close(() => resolve(bound));
      });
    });
  return (async () => {
    if (preferred !== undefined && preferred > 0) {
      const kept = await tryPort(preferred);
      if (kept !== null) return kept;
    }
    const picked = await tryPort(0);
    if (picked === null) throw new Error("no free loopback port");
    return picked;
  })();
}
