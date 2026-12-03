import { expect, test, type Page } from "@playwright/test";

const normPanel = (page: Page) =>
  page.getByRole("region", { name: "Normalisation du volume (EBU R128)" });

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
});

test("la normalisation EBU R128 s'active, survit au rechargement et se désactive", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Réglages" }).first().click();
  const panel = normPanel(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("status")).toHaveText("Désactivée.");

  await panel.getByRole("button", { name: "Activer" }).click();
  await expect(panel.getByRole("status")).toHaveText("Activée (cible -14 LUFS).");

  await page.reload();
  await expect(panel.getByRole("status")).toHaveText("Activée (cible -14 LUFS).");

  await panel.getByRole("button", { name: "Désactiver" }).click();
  await expect(panel.getByRole("status")).toHaveText("Désactivée.");
});
