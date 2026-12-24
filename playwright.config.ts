import { defineConfig, devices } from "@playwright/test";

const backendPort = process.env["SONAR_E2E_BACKEND_PORT"] ?? "8080";
const webPort = process.env["SONAR_E2E_WEB_PORT"] ?? "3000";
if (!/^\d{1,5}$/.test(webPort) || !/^\d{1,5}$/.test(backendPort)) {
  throw new Error("Invalid Sonar E2E port");
}
const backendUrl = `http://127.0.0.1:${backendPort}`;
const webUrl = `http://localhost:${webPort}`;

export default defineConfig({
  testDir: "apps/web/e2e",
  testIgnore: "pwa-offline.spec.ts",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  globalSetup: "./apps/web/e2e/global-setup.ts",
  use: {
    baseURL: webUrl,
    trace: "retain-on-failure",
    viewport: { width: 1280, height: 800 },
    storageState: {
      cookies: [],
      origins: [{ origin: webUrl, localStorage: [{ name: "sonar.locale", value: "fr" }] }],
    },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "bash scripts/e2e-backend.sh",
      url: `${backendUrl}/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `pnpm --filter @sonar/web dev --port ${webPort} --strictPort --bypass-lock`,
      env: { SONAR_DEV_BACKEND: backendUrl, VITE_SONAR_DEVTOOLS: "off" },
      url: `${webUrl}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
