import { expect, test, type Page } from "@playwright/test";

const playbackState = (page: Page) => page.evaluate(() => navigator.mediaSession.playbackState);
const player = (page: Page) => page.locator(".player");
const trackTitle = (page: Page) => page.locator(".player-title");
const timer = (page: Page) => page.getByRole("form", { name: "Minuteur de sommeil" });

const startQueue = async (page: Page): Promise<void> => {
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await page.getByRole("button", { name: /Lire / }).first().click();
  await expect.poll(() => playbackState(page)).toBe("playing");
};

const openSettings = async (page: Page): Promise<void> => {
  await page.getByRole("link", { name: "Réglages" }).first().click();
  await expect(timer(page)).toBeVisible();
};

const startTimed = async (page: Page, minutes: string): Promise<void> => {
  const field = timer(page).getByLabel("Durée en minutes");
  await field.fill(minutes);
  await field.press("Enter");
  await expect(timer(page).getByRole("status")).toHaveText(/^Arrêt prévu/);
};

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
});

test("la durée est validée au clavier et l'annulation survit au rechargement", async ({ page }) => {
  await openSettings(page);
  const field = timer(page).getByLabel("Durée en minutes");
  const status = timer(page).getByRole("status");
  await expect(field).toHaveAttribute("aria-invalid", "false");
  await timer(page).getByRole("button", { name: "Arrêter en fin de piste" }).click();
  for (const invalid of ["", "0", "-3", "1.5", "1e2", "99999999999999999999999"]) {
    await field.fill(invalid);
    await field.press("Enter");
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription("Saisis un nombre entier positif de minutes.");
    await expect(field).toBeFocused();
    await expect(status).toHaveText("Arrêt à la prochaine fin de piste.");
  }
  await startTimed(page, "13");
  await expect(field).toHaveAttribute("aria-invalid", "false");
  await expect(field).not.toHaveAttribute("aria-describedby");
  await page.reload();
  await expect(status).toHaveText(/^Arrêt prévu/);
  await timer(page).getByRole("button", { name: "Annuler le minuteur" }).press("Enter");
  await expect(status).toHaveText("Minuteur inactif.");
  await expect(field).toBeFocused();
  await page.reload();
  await expect(status).toHaveText("Minuteur inactif.");
});

test("une échéance réelle met en pause la lecture sans changer la file", async ({ page }) => {
  const start = Date.UTC(2026, 11, 2, 20);
  await page.clock.setFixedTime(start);
  await startQueue(page);
  const title = await trackTitle(page).innerText();
  await openSettings(page);
  await startTimed(page, "1");
  await page.clock.setFixedTime(start + 59_999);
  await expect.poll(() => playbackState(page)).toBe("playing");
  await page.clock.setFixedTime(start + 90_000);
  await expect.poll(() => playbackState(page)).toBe("paused");
  await expect(timer(page).getByRole("status")).toHaveText("Minuteur inactif.");
  await expect(trackTitle(page)).toHaveText(title);
  await player(page).getByRole("button", { name: "Suivant" }).click();
  await expect(trackTitle(page)).not.toHaveText(title);
  await expect.poll(() => playbackState(page)).toBe("playing");
});

test("une échéance dépassée au rechargement ne relance pas la lecture", async ({ page }) => {
  const start = Date.UTC(2026, 11, 2, 20);
  await page.clock.setFixedTime(start);
  await startQueue(page);
  const title = await trackTitle(page).innerText();
  await player(page).getByRole("button", { name: "Pause" }).click();
  await openSettings(page);
  await startTimed(page, "1");
  await page.clock.setFixedTime(start + 60_001);
  await page.reload();
  await expect(timer(page).getByRole("status")).toHaveText("Minuteur inactif.");
  await expect(trackTitle(page)).toHaveText(title);
  await expect(player(page).getByRole("button", { name: "Lire", exact: true })).toBeVisible();
  expect(await playbackState(page)).not.toBe("playing");
});

test("la fin naturelle arrête une piste répétée mais pas un saut manuel", async ({ page }) => {
  await startQueue(page);
  const first = await trackTitle(page).innerText();
  await player(page).getByRole("button", { name: "Pause" }).click();
  await openSettings(page);
  const trackEnd = timer(page).getByRole("button", { name: "Arrêter en fin de piste" });
  await trackEnd.click();
  await expect(trackEnd).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(trackEnd).toHaveAttribute("aria-pressed", "true");
  await player(page).getByRole("button", { name: "Suivant" }).click();
  await expect(trackTitle(page)).not.toHaveText(first);
  await expect.poll(() => playbackState(page)).toBe("playing");
  const title = await trackTitle(page).innerText();
  await player(page).getByRole("button", { name: "Répétition désactivée" }).click();
  await player(page).getByRole("button", { name: "Répéter la file" }).click();
  await player(page).getByRole("button", { name: "Pause" }).click();
  const seek = player(page).getByLabel("Position de lecture");
  await seek.press("End");
  await expect(trackEnd).toHaveAttribute("aria-pressed", "true");
  await seek.press("ArrowLeft");
  await player(page).getByRole("button", { name: "Lire", exact: true }).click();
  await expect(timer(page).getByRole("status")).toHaveText("Minuteur inactif.", {
    timeout: 15_000,
  });
  await expect.poll(() => playbackState(page)).toBe("paused");
  await expect(trackTitle(page)).toHaveText(title);
  await expect(player(page).getByRole("button", { name: "Répéter la piste" })).toBeVisible();
});
