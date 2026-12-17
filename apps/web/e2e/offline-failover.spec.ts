import { expect, test } from "@playwright/test";

import { signIn } from "./helpers.ts";

test("bascule hors-ligne : boucle la piste courante avec bannière sans copie locale suivante, puis reprend au retour du réseau", async ({
  page,
  context,
}) => {
  await page.goto("/login");
  await signIn(page);

  await page.getByRole("link", { name: "Réglages" }).first().click();
  const preloadPanel = page.getByRole("region", { name: "Précharger la suite" });
  await expect(preloadPanel).toBeVisible();
  await preloadPanel.getByLabel("Pistes d'avance").fill("0");
  await preloadPanel.getByLabel("Minutes d'avance").fill("0");
  await expect(preloadPanel.getByRole("status")).toHaveText("Désactivé (0)");

  await page.getByRole("link", { name: "Morceaux" }).first().click();
  const firstRow = page.locator(".track-row").first();
  await expect(firstRow).toBeVisible();
  await firstRow.locator(".track-play").click();
  await expect(page.locator(".player")).toBeVisible();
  await expect(page.locator(".player .player-title")).not.toBeEmpty();

  await context.setOffline(true);
  const titleAtCutoff = (await page.locator(".player .player-title").textContent()) ?? "";
  try {
    await expect(page.locator(".player-offline-banner")).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".player-offline-banner")).toContainText("Hors ligne");
    await expect(page.locator(".player .player-title")).toHaveText(titleAtCutoff);
  } finally {
    await context.setOffline(false);
  }

  await expect(page.locator(".player-offline-banner")).toBeHidden();
});
