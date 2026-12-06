import { defineConfig } from "vitest/config";

// Real server and agent processes: seconds, not milliseconds.
export default defineConfig({
  test: { testTimeout: 120_000, hookTimeout: 60_000 },
});
