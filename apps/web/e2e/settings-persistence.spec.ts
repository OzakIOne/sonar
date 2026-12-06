import { expect, test, type Page } from "@playwright/test";

const eqPanel = (page: Page) => page.getByRole("region", { name: "Égaliseur" });
const normPanel = (page: Page) =>
  page.getByRole("region", { name: "Normalisation du volume (EBU R128)" });
const transitionsPanel = (page: Page) =>
  page.getByRole("region", { name: "Transitions entre pistes" });
const boostPanel = (page: Page) => page.getByRole("region", { name: "Amplification du volume" });
const volumeSlider = (page: Page) => page.locator(".player").getByLabel("Volume");

const signIn = async (page: Page): Promise<void> => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

test("les réglages audio survivent à un rechargement réel et mettent à jour le lecteur", async ({
  page,
}) => {
  await signIn(page);

  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await page.getByRole("button", { name: /Lire / }).first().click();
  await expect(volumeSlider(page)).toHaveAttribute("max", "1");

  await page.getByRole("link", { name: "Réglages" }).first().click();

  const eq = eqPanel(page);
  await expect(eq.getByRole("status")).toHaveText("Désactivé.");
  await eq.getByRole("button", { name: "Activer" }).click();
  await eq.getByLabel("Préréglage").selectOption("bass");
  const band32 = eq.getByLabel("Bande 32 Hz");
  await band32.fill("8");
  await expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : +8 dB");

  const norm = normPanel(page);
  await norm.getByRole("switch", { name: "Activer" }).click();
  await expect(norm.getByRole("status")).toHaveText("Activée (cible -14 LUFS).");

  const transitions = transitionsPanel(page);
  await transitions.getByRole("button", { name: "Désactiver" }).click();
  const crossfade = transitions.getByLabel("Fondu enchaîné (crossfade)");
  await crossfade.fill("5");
  await expect(crossfade).toHaveAttribute("aria-valuetext", "5 s");

  const boost = boostPanel(page);
  await boost.getByRole("switch", { name: "Activer" }).click();
  await expect(volumeSlider(page)).toHaveAttribute("max", "2");
  await volumeSlider(page).fill("1.5");
  await expect(volumeSlider(page)).toHaveAttribute("aria-valuetext", "Volume 150 %");

  await page.reload();

  await expect(eq.getByRole("status")).toHaveText("Activé.");
  await expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : +8 dB");
  await expect(eq.getByLabel("Préréglage")).toHaveValue("custom");
  await expect(norm.getByRole("status")).toHaveText("Activée (cible -14 LUFS).");
  await expect(transitions.getByRole("status")).toHaveText("Enchaînement sans coupure désactivé.");
  await expect(crossfade).toHaveAttribute("aria-valuetext", "5 s");
  await expect(boost.getByRole("status")).toHaveText("Activée (plafond à 200 %).");
  await expect(volumeSlider(page)).toHaveAttribute("max", "2");
  await expect(volumeSlider(page)).toHaveAttribute("aria-valuetext", "Volume 150 %");

  await boost.getByRole("switch", { name: "Désactiver" }).click();
  await expect(volumeSlider(page)).toHaveAttribute("max", "1");
  await expect(volumeSlider(page)).toHaveAttribute("aria-valuetext", "Volume 100 %");
});

test("un refus de quota localStorage laisse les réglages fonctionnels sans erreur", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    };
  });

  await signIn(page);
  await page.getByRole("link", { name: "Réglages" }).first().click();

  const norm = normPanel(page);
  await expect(norm.getByRole("status")).toHaveText("Désactivée.");
  await norm.getByRole("switch", { name: "Activer" }).click();
  await expect(norm.getByRole("status")).toHaveText("Activée (cible -14 LUFS).");
  expect(pageErrors).toEqual([]);
});
