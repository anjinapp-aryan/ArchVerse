import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  envDir: "./tests",
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    globals: false,
    maxWorkers: 4,
    testTimeout: 30_000,
  },
});
