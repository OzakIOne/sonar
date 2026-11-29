import { request } from "@playwright/test";

export default async function globalSetup(): Promise<void> {
  const port = process.env["SONAR_E2E_BACKEND_PORT"] ?? "8080";
  const context = await request.newContext({ baseURL: `http://127.0.0.1:${port}` });
  const status = await context.get("/api/v1/auth/status");
  const body = (await status.json()) as { setupRequired?: boolean };
  if (body.setupRequired === true) {
    const setup = await context.post("/api/v1/auth/setup", {
      data: { username: "owner", password: "correct horse" },
    });
    const payload = (await setup.json()) as { csrfToken?: string };
    const scan = await context.post("/api/v1/library/scan?wait=true", {
      headers: { "x-sonar-csrf": payload.csrfToken ?? "" },
    });
    if (!scan.ok()) throw new Error(`scan failed: ${scan.status()}`);
  }
  await context.dispose();
}
