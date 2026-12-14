import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/app.test.ts", "test/resilience.test.ts", "test/webhook.test.ts"],
    coverage: {
      enabled: true,
      provider: "v8",
      reporter: ["lcov"],
      reportsDirectory: "coverage/integration",
      include: ["src/**/*.ts"],
    },
  },
});
