import { defineConfig, devices } from "@playwright/test";

const localUrl = "http://127.0.0.1:3131";
const externalUrl = process.env["PWA_BASE_URL"];

export default defineConfig({
  testDir: "apps/web/e2e",
  testMatch: "pwa-offline.spec.ts",
  timeout: 60_000,
  workers: 1,
  use: { baseURL: externalUrl ?? localUrl, viewport: { width: 1280, height: 800 } },
  ...(externalUrl === undefined && {
    webServer: {
      command:
        "pnpm --filter @sonar/web build && pnpm --filter @sonar/web start --host 127.0.0.1 --port 3131 --strictPort",
      url: `${localUrl}/login`,
      timeout: 120_000,
    },
  }),
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
