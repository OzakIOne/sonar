import { expect, test, type Page } from "@playwright/test";

const signInOwner = async (page: Page): Promise<void> => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

test("précharge 2 pistes d'avance et démarre la suivante hors ligne sans requête réseau", async ({
  page,
  context,
}) => {
  await signInOwner(page);

  await page.getByRole("link", { name: "Réglages" }).first().click();
  const panel = page.getByRole("region", { name: "Précharger la suite" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("status")).toHaveText("3 pistes d'avance");

  const slider = panel.getByLabel("Fenêtre de préchargement");
  await slider.fill("2");
  await expect(panel.getByRole("status")).toHaveText("2 pistes d'avance");

  await page.reload();
  await expect(panel.getByRole("status")).toHaveText("2 pistes d'avance");

  await page.getByRole("link", { name: "Morceaux" }).first().click();
  const firstPlay = page.locator(".track-row .track-play").first();
  await expect(firstPlay).toBeVisible();
  await firstPlay.click();
  await expect(page.locator(".player")).toBeVisible();

  await page.waitForFunction(async () => {
    if (!("caches" in window)) return false;
    const cache = await caches.open("sonar-preload-v1");
    const keys = await cache.keys();
    return keys.length >= 2;
  });

  const streamRequests: Array<string> = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/stream/")) {
      streamRequests.push(request.url());
    }
  });

  await context.setOffline(true);
  try {
    await page.getByRole("button", { name: "Suivant" }).click();
    await expect(page.locator(".player .player-timeline > .player-time").first()).toHaveText(
      /0:0[1-3]/,
    );
    expect(streamRequests).toHaveLength(0);
  } finally {
    await context.setOffline(false);
  }

  await page.getByRole("link", { name: "Hors-ligne" }).first().click();
  await expect(page.getByText("Rien sur cet appareil")).toBeVisible();
});
