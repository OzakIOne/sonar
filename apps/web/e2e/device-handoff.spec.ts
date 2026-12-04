import { expect, test, type Page } from "@playwright/test";

const signIn = async (page: Page): Promise<void> => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

test("transfert d'écoute confirmé entre deux navigateurs et télécommande SSE", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await signIn(page);

  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await expect(page.getByRole("heading", { name: "Morceaux" })).toBeVisible();
  await page.getByRole("button", { name: /Lire / }).first().click();

  const sourceFooter = page.locator("footer.player");
  await expect(sourceFooter).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => navigator.mediaSession.playbackState))
    .toBe("playing");
  await sourceFooter.locator(".player-btn--play").first().click();
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe("paused");
  const initialTrackTitle = (await sourceFooter.locator(".player-title").innerText()).trim();
  expect(initialTrackTitle.length).toBeGreaterThan(0);

  await sourceFooter.getByRole("button", { name: "Appareils" }).click();
  await expect(page.getByRole("region", { name: "Transfert d'écoute" })).toBeVisible();
  await page.getByRole("button", { name: "Proposer cet appareil" }).click();
  await expect(page.getByRole("button", { name: "Offre en attente de reprise…" })).toBeVisible();

  const destContext = await browser.newContext();
  try {
    const destPage = await destContext.newPage();
    await signIn(destPage);

    await destPage.getByRole("button", { name: "Appareils" }).click();
    await expect(destPage.getByRole("region", { name: "Transfert d'écoute" })).toBeVisible();

    const takeOver = destPage.getByRole("button", { name: "Reprendre ici" }).first();
    await expect(takeOver).toBeVisible({ timeout: 10_000 });
    await takeOver.click();

    // Source stops local playback and enters remote-control mode
    await expect(page.getByText(/Télécommande active/)).toBeVisible({ timeout: 10_000 });
    await expect(sourceFooter.locator(".player-btn--play").first()).toHaveAttribute(
      "aria-label",
      "Lire",
    );
    await expect
      .poll(() => page.evaluate(() => navigator.mediaSession.playbackState))
      .not.toBe("playing");

    // Destination receives the confirmed queue and track
    const destFooter = destPage.locator("footer.player");
    await expect(destFooter).toBeVisible({ timeout: 10_000 });
    await expect(destFooter.locator(".player-title")).toHaveText(initialTrackTitle);
    await expect(destFooter.locator(".player-btn--play").first()).toHaveAttribute(
      "aria-label",
      "Lire",
    );

    // Remote control from source -> destination via SSE (skip to next track)
    await page.locator(".handoff-remote-controls").getByRole("button", { name: "Suivant" }).click();
    await expect(destFooter.locator(".player-title")).not.toHaveText(initialTrackTitle, {
      timeout: 10_000,
    });
  } finally {
    await destContext.close();
  }
});
