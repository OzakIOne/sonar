import { defineConfig, devices } from "@playwright/test";
import { env } from "node:process";

const localUrl = "http://127.0.0.1:13131";
const backendPort = "18181";
const backendUrl = `http://127.0.0.1:${backendPort}`;
const externalUrl = env["PWA_BASE_URL"];

export default defineConfig({
  testDir: "apps/web/e2e",
  testMatch: "pwa-offline.spec.ts",
  outputDir: "tmp/pwa-playwright",
  timeout: 60_000,
  workers: 1,
  use: {
    baseURL: externalUrl ?? localUrl,
    trace: "retain-on-failure",
    viewport: { width: 1280, height: 800 },
  },
  ...(externalUrl === undefined && {
    webServer: [
      {
        command: "bash scripts/e2e-backend.sh",
        env: { SONAR_E2E_BACKEND_PORT: backendPort },
        url: `${backendUrl}/health`,
        reuseExistingServer: false,
        timeout: 120_000,
      },
      {
        command:
          "pnpm --filter @sonar/web build && pnpm --filter @sonar/web start --host 127.0.0.1 --port 13131 --strictPort",
        env: { SONAR_PREVIEW_BACKEND: backendUrl },
        url: `${localUrl}/login`,
        reuseExistingServer: false,
        timeout: 120_000,
      },
    ],
  }),
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
