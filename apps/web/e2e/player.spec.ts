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
  await page.getByRole("link", { name: "Bibliothèque" }).first().click();
  await expect(page.getByRole("heading", { name: "Bibliothèque" })).toBeVisible();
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

  await page.getByRole("link", { name: "File d'attente" }).first().click();
  await expect(page.getByRole("heading", { name: "File d'attente" })).toBeVisible();
  const rows = page.locator(".panel .row");
  await expect(rows.first()).toBeVisible();
  const secondRowTitle = await rows.nth(1).locator(".title span").innerText();
  await rows
    .nth(1)
    .getByRole("button", { name: /Lire cette piste/ })
    .click();
  await expect(page.locator(".player-title")).toHaveText(secondRowTitle);
  await expect(rows.nth(1)).toHaveClass(/selected/);
  await page.screenshot({ path: `${shots}/player-queue.png` });
});
