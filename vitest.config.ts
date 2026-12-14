import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.ts"],
      // The suite currently sits around 95/90/95/96. Keep a few points of
      // headroom for refactors, but fail a change that drops a whole area
      // instead of letting coverage slide back towards the old 55% floor.
      thresholds: {
        statements: 90,
        branches: 85,
        functions: 90,
        lines: 90,
      },
    },
  },
});
