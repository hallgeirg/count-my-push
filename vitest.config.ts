import { defineConfig } from "vitest/config";

// Root tests only (backend). mobile/ has its own vitest setup.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["mobile/**", "node_modules/**"],
    environment: "node",
    maxWorkers: 3,
    // The embedded database takes over 10 s to start when the build machine is busy.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
