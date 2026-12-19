import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/fixtures/**"],
    testTimeout: 60_000,
    hookTimeout: 30_000,
    maxWorkers: 3,
  },
});
