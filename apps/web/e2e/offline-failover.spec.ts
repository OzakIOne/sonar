import { expect, test, type Page } from "@playwright/test";

const signInOwner = async (page: Page): Promise<void> => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

test("bascule hors-ligne : boucle la piste courante avec bannière sans copie locale suivante, puis reprend au retour du réseau", async ({
  page,
  context,
}) => {
  await signInOwner(page);

  await page.getByRole("link", { name: "Réglages" }).first().click();
  const preloadPanel = page.getByRole("region", { name: "Précharger la suite" });
  await expect(preloadPanel).toBeVisible();
  await preloadPanel.getByLabel("Fenêtre de préchargement").fill("0");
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
