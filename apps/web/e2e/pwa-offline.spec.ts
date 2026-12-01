import { expect, test, type Page } from "@playwright/test";
import { env } from "node:process";
import { seedLibrary } from "./global-setup.ts";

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

const signInOwner = async (page: Page): Promise<void> => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

const downloadTrack = async ({ page, baseURL }: { page: Page; baseURL: string | undefined }) => {
  test.skip(env["PWA_BASE_URL"] !== undefined, "Nécessite le serveur de test et ses fixtures");
  if (baseURL === undefined) throw new Error("Missing PWA base URL");
  await seedLibrary(baseURL);
  await signInOwner(page);
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  const row = page.locator(".track-row").filter({
    has: page.getByRole("button", { name: "Lire Salle Commune", exact: true }),
  });
  await row.locator(".track-more").click();
  await page.getByRole("menuitem", { name: "Garder hors-ligne" }).click();
  await expect(page.getByText("Gardé hors-ligne", { exact: true })).toBeVisible();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
};

const playButton = (page: Page) =>
  page.getByRole("main").getByRole("button", { name: "Lire Salle Commune", exact: true });

const playbackAdvanced = (page: Page) =>
  expect(page.locator(".player .player-timeline > .player-time").first()).toHaveText(/0:0[1-3]/);

test("PWA : joue un morceau téléchargé après rechargement hors ligne", async ({
  baseURL,
  page,
  context,
}) => {
  await downloadTrack({ page, baseURL });
  await context.setOffline(true);
  try {
    await page.goto("/offline");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Hors-ligne" })).toBeVisible();
    await expect(page.getByRole("main").getByText("Salle Commune", { exact: true })).toBeVisible();
    await playButton(page).click({ timeout: 5000 });
    await expect(page.locator(".player-title").first()).toHaveText("Salle Commune");
    await playbackAdvanced(page);
  } finally {
    await context.setOffline(false);
  }
});

test("PWA : un téléchargement évincé ne démarre pas de flux réseau", async ({ baseURL, page }) => {
  await downloadTrack({ page, baseURL });
  await page.goto("/offline");
  expect(await page.evaluate(() => caches.delete("sonar-offline-v1"))).toBe(true);
  const streamRequests: Array<string> = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.includes("/api/v1/stream/")) {
      streamRequests.push(request.url());
    }
  });
  await playButton(page).click();
  await expect(page.getByText(/^Fichier indisponible sur cet appareil/)).toBeVisible();
  await expect(page.locator(".player-title").filter({ hasText: "Salle Commune" })).toHaveCount(0);
  expect(streamRequests).toEqual([]);
});

test("PWA : la déconnexion verrouille les téléchargements sans les supprimer", async ({
  baseURL,
  page,
  context,
}) => {
  await downloadTrack({ page, baseURL });
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await context.setOffline(true);
  try {
    await page.goto("/offline");
    await page.reload();
    await playButton(page).click();
    await expect(page.getByText(/^Reconnecte-toi au compte précédemment déconnecté/)).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await signInOwner(page);
  await context.setOffline(true);
  try {
    await page.goto("/offline");
    await playButton(page).click();
    await playbackAdvanced(page);
  } finally {
    await context.setOffline(false);
  }
});
