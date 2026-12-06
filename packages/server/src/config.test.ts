import { describe, expect, it } from "vitest";
import { loadServerConfig } from "./config.ts";

const base = {
  argv: [],
  env: {},
  platform: "linux" as const,
  homeDir: "/home/ada",
  buildKind: "dev" as const,
};

describe("loadServerConfig", () => {
  it("defaults to loopback and the default port", () => {
    const result = loadServerConfig(base);
    expect(result.ok && result.value).toMatchObject({
      host: "127.0.0.1",
      port: 4319,
      logLevel: "info",
      dataDir: { path: "/home/ada/.local/share/codeforge-dev", source: "default" },
    });
  });

  it("takes flags over environment variables", () => {
    const result = loadServerConfig({
      ...base,
      argv: ["--port", "5000", "--log-level", "debug", "--data-dir", "/d"],
      env: { CODEFORGE_PORT: "6000", CODEFORGE_LOG_LEVEL: "warn", CODEFORGE_HOST: "0.0.0.0" },
    });
    expect(result.ok && result.value).toMatchObject({
      host: "0.0.0.0",
      port: 5000,
      logLevel: "debug",
      dataDir: { path: "/d", source: "flag" },
    });
  });

  it("rejects bad values with a message", () => {
    for (const argv of [["--port", "70000"], ["--port", "abc"], ["--log-level", "loud"], ["--x"]]) {
      const result = loadServerConfig({ ...base, argv });
      expect(result.ok, argv.join(" ")).toBe(false);
      if (!result.ok) expect(result.error.message.length).toBeGreaterThan(0);
    }
  });
});

describe("TLS settings (08)", () => {
  it("takes a certificate and key together, from flags or the environment", () => {
    const flags = loadServerConfig({
      ...base,
      argv: ["--tls-cert", "/c.pem", "--tls-key", "/k.pem"],
    });
    expect(flags.ok && flags.value.tls).toEqual({ certPath: "/c.pem", keyPath: "/k.pem" });
    const env = loadServerConfig({
      ...base,
      env: { CODEFORGE_TLS_CERT: "/c.pem", CODEFORGE_TLS_KEY: "/k.pem" },
    });
    expect(env.ok && env.value.tls).toEqual({ certPath: "/c.pem", keyPath: "/k.pem" });
    const half = loadServerConfig({ ...base, argv: ["--tls-cert", "/c.pem"] });
    expect(half.ok).toBe(false);
    const none = loadServerConfig(base);
    expect(none.ok && none.value.tls).toBeUndefined();
  });
});
