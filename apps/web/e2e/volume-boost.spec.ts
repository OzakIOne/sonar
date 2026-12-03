import { expect, test, type Page } from "@playwright/test";

const boostPanel = (page: Page) => page.getByRole("region", { name: "Amplification du volume" });

const volumeSlider = (page: Page) => page.locator(".player").getByLabel("Volume");

const openSettings = async (page: Page): Promise<void> => {
  await page.getByRole("link", { name: "Réglages" }).first().click();
  await expect(boostPanel(page)).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
});

test("l'amplification du volume s'active, survit au rechargement et se rabat à 100 % à la désactivation", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await page.getByRole("button", { name: /Lire / }).first().click();
  await expect(volumeSlider(page)).toHaveAttribute("max", "1");

  await openSettings(page);
  const panel = boostPanel(page);
  await expect(panel.getByRole("status")).toHaveText("Désactivée (plafond à 100 %).");

  await panel.getByRole("button", { name: "Activer" }).click();
  await expect(panel.getByRole("status")).toHaveText("Activée (plafond à 200 %).");
  await expect(volumeSlider(page)).toHaveAttribute("max", "2");

  await volumeSlider(page).fill("1.5");
  await expect(volumeSlider(page)).toHaveAttribute("aria-valuetext", "Volume 150 %");

  await page.reload();
  await expect(panel.getByRole("status")).toHaveText("Activée (plafond à 200 %).");
  await expect(volumeSlider(page)).toHaveAttribute("max", "2");
  await expect(volumeSlider(page)).toHaveAttribute("aria-valuetext", "Volume 150 %");

  await panel.getByRole("button", { name: "Désactiver" }).click();
  await expect(panel.getByRole("status")).toHaveText("Désactivée (plafond à 100 %).");
  await expect(volumeSlider(page)).toHaveAttribute("max", "1");
  await expect(volumeSlider(page)).toHaveAttribute("aria-valuetext", "Volume 100 %");

  await page.reload();
  await expect(panel.getByRole("status")).toHaveText("Désactivée (plafond à 100 %).");
  await expect(volumeSlider(page)).toHaveAttribute("max", "1");
  await expect(volumeSlider(page)).toHaveAttribute("aria-valuetext", "Volume 100 %");
});
