import { expect, test, type Page } from "@playwright/test";

const player = (page: Page) => page.locator(".player");
const settings = (page: Page) => page.getByRole("region", { name: "Raccourcis du lecteur" });
const capture = (page: Page) => settings(page).getByRole("textbox");
const edit = (page: Page, action: string) =>
  settings(page).getByRole("button", { name: `Modifier le raccourci : ${action}` });
const muteAction = "Couper ou rétablir le son";
const shuffleAction = "Lecture aléatoire";
const mute = (page: Page) =>
  player(page).getByRole("button", { name: /^(Couper|Rétablir) le son$/ });
const shuffle = (page: Page) => player(page).getByRole("button", { name: shuffleAction });

const openSettings = async (page: Page) => {
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(settings(page)).toBeVisible();
};

const startCapture = async (page: Page, action: string) => {
  await edit(page, action).press("Enter");
  await expect(capture(page)).toHaveAccessibleName(`Nouveau raccourci : ${action}`);
  await expect(capture(page)).toBeFocused();
};

const assign = async (page: Page, options: { action: string; key: string }) => {
  await startCapture(page, options.action);
  await page.keyboard.press(options.key);
  await expect(edit(page, options.action)).toBeFocused();
};

const openHelp = async (page: Page) => {
  await page.keyboard.press("?");
  const help = player(page).getByRole("dialog", { name: "Raccourcis" });
  await expect(help).toBeVisible();
  return help;
};

const expectMuted = async (page: Page, muted: boolean) =>
  expect(mute(page)).toHaveAttribute("aria-pressed", String(muted));

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await page.getByRole("button", { name: /Lire / }).first().click();
  await expect(player(page)).toBeVisible();
  await openSettings(page);
});

test("la touche active, l'aide et le contrôle changent ensemble et survivent au rechargement", async ({
  page,
}) => {
  await expect(mute(page)).toHaveAttribute("aria-keyshortcuts", "M");
  await assign(page, { action: muteAction, key: "x" });
  await expect(mute(page)).toHaveAttribute("aria-keyshortcuts", "X");
  await page.keyboard.press("m");
  await expectMuted(page, false);
  await page.keyboard.press("x");
  await expectMuted(page, true);

  const help = await openHelp(page);
  const helpRow = help.locator(".shortcut-row").filter({ hasText: muteAction });
  await expect(helpRow.locator("kbd")).toHaveText("X");
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();

  await page.reload();
  await expect(mute(page)).toHaveAttribute("aria-keyshortcuts", "X");
  await page.keyboard.press("x");
  await expectMuted(page, false);

  await settings(page)
    .getByRole("button", { name: `Désactiver le raccourci : ${muteAction}` })
    .press("Enter");
  await expect(mute(page)).not.toHaveAttribute("aria-keyshortcuts");
  await page.keyboard.press("x");
  await expectMuted(page, false);
  await mute(page).press("Enter");
  await expectMuted(page, true);
  await openHelp(page);
  await expect(helpRow).toHaveCount(0);
  await page.keyboard.press("Escape");

  const next = player(page).getByRole("button", { name: /^Suivant/ });
  await assign(page, { action: "Piste suivante", key: "n" });
  await expect(next).toHaveAttribute("aria-keyshortcuts", "N");
  await settings(page)
    .getByRole("button", { name: "Rétablir les valeurs par défaut" })
    .press("Enter");
  await expect(mute(page)).toHaveAttribute("aria-keyshortcuts", "M");
  await expect(next).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowRight");
  const title = await player(page).locator(".player-title").innerText();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(player(page).locator(".player-title")).not.toHaveText(title);
  await page.reload();
  await expect(next).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowRight");
  await expect(mute(page)).toHaveAttribute("aria-keyshortcuts", "M");
});

test("les conflits, les touches réservées et Échap n'altèrent ni le lecteur ni les autres champs", async ({
  page,
}) => {
  const minutes = page.getByLabel("Durée en minutes");
  await minutes.fill("13");
  await minutes.press("m");
  await expect(minutes).toHaveValue("13m");
  await expectMuted(page, false);

  await startCapture(page, shuffleAction);
  await page.keyboard.press("Shift+M");
  await expect(settings(page).getByRole("status")).toContainText(muteAction);
  await expect(capture(page)).toBeFocused();
  await expectMuted(page, false);
  for (const key of ["g", "/", "Control+k", "ArrowDown"]) {
    await page.keyboard.press(key);
    await expect(settings(page).getByRole("status")).toContainText("réservée");
    await expect(capture(page)).toBeFocused();
  }
  await expect(page.getByRole("region", { name: "Palette de commandes" })).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(edit(page, shuffleAction)).toBeFocused();
  await expect(shuffle(page)).toHaveAttribute("aria-keyshortcuts", "S");
  await expect(mute(page)).toHaveAttribute("aria-keyshortcuts", "M");
  await expect(minutes).toHaveValue("13m");

  await startCapture(page, shuffleAction);
  await page.keyboard.press("Tab");
  await expect(capture(page)).toBeHidden();
  await expect(edit(page, "Changer la répétition")).toBeFocused();
  await page.keyboard.press("f");
  const queue = player(page).getByRole("dialog", { name: "À suivre" });
  await expect(queue).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(queue).toBeHidden();
  await page.keyboard.press("g");
  await page.keyboard.press("f");
  await expect(page.getByRole("heading", { name: "File d'attente" })).toBeVisible();
  await expect(queue).toBeHidden();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("textbox", { name: "Recherche" });
  await expect(palette).toBeFocused();
  await page.keyboard.type("m");
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await expectMuted(page, false);
});

test("Espace réaffectée laisse les boutons focalisés s'activer normalement", async ({ page }) => {
  await assign(page, { action: "Lire ou mettre en pause", key: "b" });
  await assign(page, { action: muteAction, key: "Space" });
  await expect(mute(page)).toHaveAttribute("aria-keyshortcuts", "Space");
  await shuffle(page).press("Space");
  await expect(shuffle(page)).toHaveAttribute("aria-pressed", "true");
  await expectMuted(page, false);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("region", { name: "Palette de commandes" });
  await expect(palette.getByRole("button", { name: "Lecture / Pause B" })).toBeVisible();
});

test("deux onglets gardent les changements indépendants du même profil", async ({
  page,
  context,
}) => {
  const second = await context.newPage();
  await second.goto("/settings");
  await expect(settings(second)).toBeVisible();
  const muteKey = settings(second)
    .getByRole("listitem")
    .filter({ hasText: muteAction })
    .locator("kbd");
  const shuffleKeys = settings(second)
    .getByRole("listitem")
    .filter({ hasText: shuffleAction })
    .locator("kbd");
  await expect(muteKey).toHaveText("M");
  await assign(page, { action: muteAction, key: "x" });
  await assign(second, { action: shuffleAction, key: "Alt+z" });
  await expect(muteKey).toHaveText("X");
  await expect(shuffle(page)).toHaveAttribute("aria-keyshortcuts", "Alt+Z");
  await page.keyboard.press("Alt+z");
  await expect(shuffle(page)).toHaveAttribute("aria-pressed", "true");
  await second.reload();
  await expect(muteKey).toHaveText("X");
  await expect(shuffleKeys).toHaveText(["Alt", "Z"]);
});
