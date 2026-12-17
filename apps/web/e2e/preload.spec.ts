import { expect, test } from "@playwright/test";

import { signIn } from "./helpers.ts";

test("précharge 2 pistes d'avance et démarre la suivante hors ligne sans requête réseau", async ({
  page,
  context,
}) => {
  await page.goto("/login");
  await signIn(page);

  await page.getByRole("link", { name: "Réglages" }).first().click();
  const panel = page.getByRole("region", { name: "Précharger la suite" });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("status")).toHaveText("3 pistes ou 5 minutes d'avance");

  await panel.getByLabel("Minutes d'avance").fill("0");
  await panel.getByLabel("Pistes d'avance").fill("2");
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
