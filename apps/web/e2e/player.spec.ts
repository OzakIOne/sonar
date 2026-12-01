import { expect, test, type Page } from "@playwright/test";

const shots = "/tmp/sonar-e2e-shots";

const positionSeconds = async (page: Page): Promise<number> => {
  const label = await page.locator(".player-time").first().innerText();
  const [minutes, seconds] = label.split(":").map(Number);
  return (minutes ?? 0) * 60 + (seconds ?? 0);
};

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
});

test("la barre de lecture pilote piste, modes, volume et position", async ({ page }) => {
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await expect(page.getByRole("heading", { name: "Morceaux" })).toBeVisible();
  await page.getByRole("button", { name: /Lire / }).first().click();

  const player = page.locator(".player");
  await expect(player).toBeVisible();
  const first = await page.locator(".player-title").innerText();
  await expect
    .poll(() => page.evaluate(() => navigator.mediaSession.playbackState))
    .toBe("playing");

  await player.getByRole("button", { name: "Suivant" }).click();
  await expect(page.locator(".player-title")).not.toHaveText(first);
  await player.getByRole("button", { name: "Précédent" }).click();
  await expect(page.locator(".player-title")).toHaveText(first);

  const shuffle = player.getByRole("button", { name: "Lecture aléatoire" });
  await expect(shuffle).toHaveAttribute("aria-pressed", "false");
  await shuffle.click();
  await expect(shuffle).toHaveAttribute("aria-pressed", "true");
  await shuffle.click();
  await expect(shuffle).toHaveAttribute("aria-pressed", "false");

  const repeat = player.locator('button[aria-label="Répétition désactivée"]');
  await expect(repeat).toHaveAttribute("aria-pressed", "false");
  await repeat.click();
  await expect(player.locator('button[aria-label="Répéter la file"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await player.locator('button[aria-label="Répéter la file"]').click();
  await expect(player.locator('button[aria-label="Répéter la piste"]')).toBeVisible();
  await expect(player.locator(".player-badge")).toHaveText("1");
  await player.locator('button[aria-label="Répéter la piste"]').click();
  await expect(player.locator('button[aria-label="Répétition désactivée"]')).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  await player.getByRole("button", { name: "Pause" }).click();
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe("paused");

  const seek = player.getByLabel("Position de lecture");
  const seekMax = Number(await seek.getAttribute("max"));
  expect(seekMax).toBeGreaterThan(1);
  await seek.focus();
  await seek.press("End");
  await expect.poll(() => positionSeconds(page)).toBe(seekMax);
  await seek.press("Home");
  await expect.poll(() => positionSeconds(page)).toBe(0);

  const volume = player.getByLabel("Volume");
  await volume.focus();
  await volume.press("Home");
  await expect(volume).toHaveValue("0");
  await player.getByRole("button", { name: "Couper le son" }).click();
  await expect(player.getByRole("button", { name: "Rétablir le son" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await player.getByRole("button", { name: "Rétablir le son" }).click();
  await expect(player.getByRole("button", { name: "Couper le son" })).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  await page.screenshot({ path: `${shots}/player-controls.png` });

  await player.getByRole("button", { name: "Avancer de 10 secondes" }).click();
  await expect.poll(() => positionSeconds(page)).toBeGreaterThan(0);
  const skipped = await positionSeconds(page);
  await player.getByRole("button", { name: "Reculer de 10 secondes" }).click();
  await expect.poll(() => positionSeconds(page)).toBeLessThan(skipped);

  await expect(player.locator(".player-seek-buffer")).toBeVisible();
  await expect(volume).toHaveAttribute("aria-valuetext", /\d+\s*%$/);

  const queueToggle = player.getByRole("button", { name: /File d'attente/ });
  await expect(queueToggle).toHaveAttribute("aria-expanded", "false");
  await queueToggle.click();
  await expect(queueToggle).toHaveAttribute("aria-expanded", "true");
  const queuePanel = player.locator(".player-panel--queue");
  await expect(queuePanel).toBeVisible();
  await expect
    .poll(() => queuePanel.evaluate((element) => getComputedStyle(element).opacity))
    .toBe("1");
  const ahead = queuePanel.locator(".player-panel-row");
  await expect(ahead.first()).toBeVisible();
  const aheadTitle = await ahead.first().locator(".player-panel-title span").innerText();
  await page.screenshot({ path: `${shots}/player-queue-panel.png` });

  await ahead.first().getByRole("button").first().click();
  await expect(page.locator(".player-title")).toHaveText(aheadTitle);
  await expect(queuePanel).toBeHidden();

  await player.getByRole("button", { name: /File d'attente/ }).click();
  await page.keyboard.press("Escape");
  await expect(queuePanel).toBeHidden();

  await player.getByRole("button", { name: "Raccourcis" }).click();
  const helpPanel = player.locator(".player-panel--help");
  await expect(helpPanel).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(helpPanel).toBeHidden();

  await queueToggle.click();
  await queuePanel.getByRole("link", { name: "Toute la file" }).click();
  await expect(page.getByRole("heading", { name: "File d'attente" })).toBeVisible();
  const rows = page.locator(".queue-list .queue-row");
  await expect(rows.first()).toBeVisible();
  const secondRowTitle = await rows.nth(1).locator(".queue-row-title").innerText();
  await rows
    .nth(1)
    .getByRole("button", { name: `Lire ${secondRowTitle}`, exact: true })
    .click();
  await expect(page.locator(".player-title")).toHaveText(secondRowTitle);
  await page.screenshot({ path: `${shots}/player-queue.png` });
});

test.describe("la barre de lecture tient sur un téléphone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("le mini-lecteur ouvre la feuille lecture en cours plein écran", async ({ page }) => {
    await page.locator(".tabs").getByRole("link", { name: "Bibliothèque" }).click();
    await expect(page.getByRole("heading", { name: "Morceaux" })).toBeVisible();
    await page.getByRole("button", { name: /Lire / }).first().click();

    const mini = page.locator(".player-mini");
    await expect(mini).toBeVisible();
    const play = mini.getByRole("button", { name: "Pause" });
    const box = await play.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(40);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
    await expect(mini.getByRole("button", { name: "Suivant" })).toBeVisible();

    await mini.locator(".player-mini-open").click();
    const sheet = page.locator(".player-sheet");
    await expect(sheet).toBeVisible();
    for (const name of ["Précédent", "Suivant", "Lecture aléatoire"]) {
      await expect(sheet.getByRole("button", { name })).toBeVisible();
    }
    const sheetBox = await sheet.boundingBox();
    const viewport = page.viewportSize();
    expect(sheetBox?.width ?? 0).toBeGreaterThan((viewport?.width ?? 0) * 0.9);
    await page.screenshot({ path: `${shots}/player-mobile.png` });
  });
});
