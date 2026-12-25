import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: false,
    projects: [
      {
        test: {
          name: "isolated-web",
          include: ["apps/web/**/*.test.ts"],
          setupFiles: ["apps/web/src/french-test-locale.ts"],
          isolate: true,
        },
      },
      {
        test: {
          name: "web-e2e",
          include: ["packages/web-e2e/**/*.test.ts"],
          isolate: false,
          testTimeout: 15_000,
        },
      },
      {
        test: {
          name: "shared",
          include: [
            "apps/server-effect/**/*.test.ts",
            "apps/mcp/**/*.test.ts",
            "packages/**/*.test.ts",
            "scripts/**/*.test.ts",
            "plugins/**/*.test.ts",
          ],
          exclude: [...configDefaults.exclude, "packages/web-e2e/**/*.test.ts"],
          isolate: false,
        },
      },
    ],
  },
});
