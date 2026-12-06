import { expect, test, type Page } from "@playwright/test";

const eqPanel = (page: Page) => page.getByRole("region", { name: "Égaliseur" });

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
});

test("l'égaliseur s'active, applique un préréglage, ajuste une bande et survit au rechargement", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Réglages" }).first().click();
  const panel = eqPanel(page);
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("status")).toHaveText("Désactivé.");

  await panel.getByRole("button", { name: "Activer" }).click();
  await expect(panel.getByRole("status")).toHaveText("Activé.");

  const preset = panel.getByLabel("Préréglage");
  await preset.selectOption("bass");
  const band32 = panel.getByLabel("Bande 32 Hz");
  await expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : +6 dB");

  await band32.fill("8");
  await expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : +8 dB");
  await expect(preset).toHaveValue("custom");

  await page.reload();
  await expect(panel.getByRole("status")).toHaveText("Activé.");
  await expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : +8 dB");
  await expect(preset).toHaveValue("custom");

  await panel.getByRole("button", { name: "Réinitialiser" }).click();
  await expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : 0 dB");
  await expect(preset).toHaveValue("flat");

  await band32.click();
  await expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : 0 dB");

  await panel.getByRole("button", { name: "SVG", exact: true }).click();
  await band32.click();
  await expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : 0 dB");
});
