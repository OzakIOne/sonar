import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "apps/web/e2e",
  testMatch: "pwa-offline.spec.ts",
  timeout: 60_000,
  workers: 1,
  use: { viewport: { width: 1280, height: 800 } },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
