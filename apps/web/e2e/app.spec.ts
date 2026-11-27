import { expect, test } from "@playwright/test";

const shots = "/tmp/sonar-e2e-shots";

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Bibliothèque" })).toBeVisible();
});

test("bibliothèque, recherche et lecture", async ({ page }) => {
  await expect(page.getByText(/12 pistes/)).toBeVisible();
  await page.screenshot({ path: `${shots}/library.png`, fullPage: false });

  await page.getByRole("searchbox").fill("nuit");
  await expect(page.getByText(/Nuit Blanche/).first()).toBeVisible();

  const play = page.getByRole("button", { name: /Lire / }).first();
  await play.click();
  await expect(page.locator(".player")).toBeVisible();
  await page.waitForTimeout(2500);
  const metadata = await page.evaluate(() => navigator.mediaSession.metadata?.title ?? "");
  expect(metadata.length).toBeGreaterThan(0);
  await page.screenshot({ path: `${shots}/player.png` });
});

test("album, tags et page playlists", async ({ page }) => {
  await page.getByRole("link", { name: "Albums" }).first().click();
  await expect(page.getByRole("heading", { name: "Albums" })).toBeVisible();
  await page.locator(".card").first().click();
  await expect(page).toHaveURL(/\/albums\//);
  await expect(page.getByText(/Tags de l'album/)).toBeVisible();
  await expect(page.getByText(/invalid_limit/)).toHaveCount(0);
  await page.screenshot({ path: `${shots}/album.png` });

  await page.getByRole("link", { name: "Playlists" }).first().click();
  await expect(page.getByRole("heading", { name: "Playlists" })).toBeVisible();
  await page.screenshot({ path: `${shots}/playlists.png` });

  await page.getByRole("link", { name: "Réglages" }).first().click();
  await expect(page.getByRole("heading", { name: "Réglages" })).toBeVisible();
  await page.screenshot({ path: `${shots}/settings.png` });
});

test("mobile : onglets et navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/login");
  await page.screenshot({ path: `${shots}/mobile-login.png` });
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.locator(".tabs")).toBeVisible();
  await expect(page.getByText(/12 pistes/)).toBeVisible();
  await page.screenshot({ path: `${shots}/mobile-library.png` });
});
