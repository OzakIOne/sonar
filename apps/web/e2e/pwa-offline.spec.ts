import { expect, test } from "@playwright/test";

const base = process.env["PWA_BASE_URL"];

test.skip(base === undefined, "requires a production server through e2e:pwa");

test("PWA : le shell démarre hors-ligne depuis le précache", async ({ page, context }) => {
  await page.goto(`${base}/login`);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForTimeout(800);

  await context.setOffline(true);
  try {
    await page.reload();
    await expect(page.getByText("sonar").first()).toBeVisible();
    await page.screenshot({ path: "/tmp/sonar-e2e-shots/pwa-offline.png" });
  } finally {
    await context.setOffline(false);
  }
});
