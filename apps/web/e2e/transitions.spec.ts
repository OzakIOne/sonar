import { expect, test, type Page } from "@playwright/test";

const transitionsPanel = (page: Page) =>
  page.getByRole("region", { name: "Transitions entre pistes" });

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
});

test("gapless et crossfade se configurent et survivent au rechargement", async ({ page }) => {
  await page.getByRole("link", { name: "Réglages" }).first().click();
  const panel = transitionsPanel(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("status")).toHaveText("Enchaînement sans coupure activé.");

  const crossfade = panel.getByLabel("Fondu enchaîné (crossfade)");
  await expect(crossfade).toHaveAttribute("aria-valuetext", "Désactivé (0 s)");

  await panel.getByRole("button", { name: "Désactiver" }).click();
  await expect(panel.getByRole("status")).toHaveText("Enchaînement sans coupure désactivé.");

  await crossfade.fill("5");
  await expect(crossfade).toHaveAttribute("aria-valuetext", "5 s");

  await page.reload();
  await expect(panel.getByRole("status")).toHaveText("Enchaînement sans coupure désactivé.");
  await expect(crossfade).toHaveAttribute("aria-valuetext", "5 s");

  await panel.getByRole("button", { name: "Activer" }).click();
  await expect(panel.getByRole("status")).toHaveText("Enchaînement sans coupure activé.");
  await crossfade.fill("0");
  await expect(crossfade).toHaveAttribute("aria-valuetext", "Désactivé (0 s)");
});
