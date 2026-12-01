import { expect, test } from "@playwright/test";

test("PWA : recharge le shell et ouvre une route inédite hors ligne", async ({ page, context }) => {
  await page.goto("/login");
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  await context.setOffline(true);
  try {
    await page.reload();
    await expect(
      page.getByRole("heading", { name: /se connecter|créer ton compte/i }),
    ).toBeVisible();
    await page.goto("/offline");
    await expect(page.getByRole("link", { name: "sonar", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: /hors.ligne/i })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
