import { expect, test } from "@playwright/test";

const shots = "/tmp/sonar-e2e-shots";

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
  await expect(page.getByText("Nouveautés")).toBeVisible();
  await page.screenshot({ path: `${shots}/home.png` });
});

test("la recherche rapide ouvre la palette et la bibliothèque", async ({ page }) => {
  await page
    .getByRole("button", { name: /Rechercher/ })
    .first()
    .click();
  const palette = page.getByRole("region", { name: "Palette de commandes" });
  const search = palette.getByRole("textbox", { name: "Recherche" });
  await expect(search).toBeFocused();
  await search.fill("morceaux");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/library$/);
  await expect(page.getByText(/Nuit Blanche/).first()).toBeVisible();
});

test("bibliothèque, recherche et lecture", async ({ page }) => {
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await expect(page.getByRole("heading", { name: "Morceaux" })).toBeVisible();
  await expect(page.getByText(/12 morceaux/)).toBeVisible();
  await page.screenshot({ path: `${shots}/library.png`, fullPage: false });

  await page.getByRole("searchbox").fill("nuit");
  await expect(page.getByText(/^2 morceaux\b/)).toBeVisible();

  await page.getByRole("button", { name: "Lire Nuit Blanche", exact: true }).click();
  await expect(page.locator(".player-title")).toHaveText("Nuit Blanche");
  await expect(page.locator(".player")).toBeVisible();
  const title = await page.locator(".player-title").innerText();
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.metadata?.title)).toBe(title);
  await page.screenshot({ path: `${shots}/player.png` });

  const queueToggle = page.locator(".player").getByRole("button", { name: /File d'attente/ });
  await page.keyboard.press("f");
  await expect(queueToggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(queueToggle).toHaveAttribute("aria-expanded", "false");

  await page.keyboard.press("g");
  await page.keyboard.press("f");
  await expect(page.getByRole("heading", { name: "File d'attente" })).toBeVisible();
  await expect(queueToggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".player-title")).toHaveText(title);
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.metadata?.title)).toBe(title);
});

test("album, tags et page playlists", async ({ page }) => {
  await page.getByRole("link", { name: "Albums" }).first().click();
  await expect(page.getByRole("heading", { name: "Albums" })).toBeVisible();
  await page.locator(".album-tile a").first().click();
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

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter" }).click();
  expect((await download).suggestedFilename()).toContain("sonar-export");
});

test("tags : création puis application à un album", async ({ page }) => {
  await page.getByRole("link", { name: "Tags" }).first().click();
  await expect(page.getByRole("heading", { name: "Tags" })).toBeVisible();
  const create = page.locator("form").filter({ hasText: "Nouveau tag" });
  const openCreate = page.getByRole("button", { name: "Créer un tag" });
  await expect(openCreate.or(create)).toBeVisible();
  if (await openCreate.isVisible()) await openCreate.click();
  const facet = create.getByRole("combobox", { name: "Catégorie" });
  await facet.selectOption("bpm");
  await expect(facet).toHaveValue("bpm");
  await facet.selectOption("custom");
  const tagName = `E2E Album ${Date.now()}`;
  const nameInput = create.getByLabel("Nom");
  await nameInput.fill(tagName);
  await nameInput.press("Enter");
  await expect(page.getByText(tagName).first()).toBeVisible();

  await page.getByRole("link", { name: "Albums" }).first().click();
  await page.locator(".album-tile a").first().click();
  await expect(page.getByText(/Tags de l'album/)).toBeVisible();
  const panel = page.locator(".tag-panel").first();
  const picker = panel.getByRole("combobox", { name: "Ajouter un tag" });
  await picker.fill(tagName);
  await panel.getByRole("option", { name: new RegExp(tagName) }).click();
  await expect(panel.getByRole("button", { name: `Retirer ${tagName}` })).toBeVisible();
  await page.screenshot({ path: `${shots}/album-tags.png` });
});

test("playlists : règle dans l'inspecteur, aperçu et pin", async ({ page }) => {
  await page.getByRole("link", { name: "Playlists" }).first().click();
  await expect(page.getByRole("heading", { name: "Playlists" })).toBeVisible();
  const create = page.locator("form.create-playlist");
  await create.getByPlaceholder("Nouvelle playlist").fill("E2E Auto");
  await create.getByPlaceholder("Nouvelle playlist").press("Enter");

  await expect(page).toHaveURL(/\/playlists\/.+/);
  await expect(page.getByRole("heading", { name: "E2E Auto" })).toBeVisible();
  const inspector = page.locator(".inspector");
  await expect(inspector.getByText("E2E Auto")).toBeVisible();
  await inspector.getByRole("button", { name: "Automatique", exact: true }).click();
  await inspector.getByRole("textbox", { name: "Règle" }).fill("sort:-playCount");
  await expect(inspector.getByText(/La règle trouve/)).toBeVisible();
  await inspector.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.locator(".toast-region").getByText("Règle enregistrée")).toBeVisible();

  await page
    .getByRole("button", { name: /^Épingler/ })
    .first()
    .click();
  await expect(inspector.getByText(/Épinglé/i).first()).toBeVisible();
  await page.screenshot({ path: `${shots}/playlist-rule.png` });
});

test("hors-ligne : téléchargement puis lecture sans réseau", async ({ page, context }) => {
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await expect(page.getByRole("heading", { name: "Morceaux" })).toBeVisible();
  const first = page.locator(".track-row").first();
  const expectedTitle = await first.locator(".track-title").first().innerText();
  await first.locator(".track-more").click();
  await page.getByRole("menuitem", { name: "Garder hors-ligne" }).click();
  await expect(page.locator(".toast-region").getByText("Gardé hors-ligne")).toBeVisible();

  await context.setOffline(true);
  try {
    await first.getByRole("button", { name: /Lire / }).click();
    await expect(page.locator(".player-title").first()).toHaveText(expectedTitle);
    const title = await page.evaluate(() => navigator.mediaSession.metadata?.title ?? "");
    expect(title).toBe(expectedTitle);
    await page.screenshot({ path: `${shots}/offline-player.png` });
  } finally {
    await context.setOffline(false);
  }

  await page.goto("/offline");
  await expect(page.getByRole("heading", { name: "Hors-ligne" })).toBeVisible();
  await expect(page.locator("main").getByText(/utilisés|(Ko|Mo) sur /)).toBeVisible();
  await page.screenshot({ path: `${shots}/offline.png` });
});

test("plugins : liste et page d'exemple", async ({ page }) => {
  await page.goto("/plugins");
  await expect(page.getByRole("heading", { name: "Extensions" })).toBeVisible();
  await expect(page.getByText("Listening stats")).toBeVisible();
  await page.screenshot({ path: `${shots}/plugins.png` });

  await page.getByRole("link", { name: /Listening stats/ }).click();
  await expect(page.getByRole("heading", { name: "Statistiques d'écoute" })).toBeVisible();
  await expect(page.getByText("Écoutes enregistrées")).toBeVisible();
  await page.screenshot({ path: `${shots}/plugin-detail.png` });
});

test("la palette rend le focus à la recherche et navigue au clavier", async ({ page }) => {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("region", { name: "Palette de commandes" });
  const search = palette.getByRole("textbox", { name: "Recherche" });
  await expect(search).toBeFocused();
  await search.fill("albums");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/albums$/);
  await expect(palette).toBeHidden();
});

test("la déconnexion revient à la connexion sans données de session", async ({ page }) => {
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await expect(page.getByText(/12 morceaux/)).toBeVisible();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("Identifiant")).toBeVisible();
  await page.goto("/library");
  await expect(page.getByText(/12 morceaux/)).toHaveCount(0);
});

test("la bibliothèque garde le focus et l'URL quand on tape une recherche", async ({ page }) => {
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  const search = page.getByRole("searchbox");
  await search.pressSequentially("nuit");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("nuit");
  await expect(page).toHaveURL(/\/library\?.*q=nuit/);
  await expect(page.getByText(/Nuit Blanche/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole("searchbox")).toHaveValue("nuit");
  await expect(page.getByText(/Nuit Blanche/).first()).toBeVisible();
});

test("la requête DSL se restaure depuis l'URL", async ({ page }) => {
  await page.goto("/query?query=sort%3Atitle");
  await expect(page.getByRole("textbox", { name: "Requête" })).toHaveValue("sort:title");
  await expect(page.getByText(/Nuit Blanche|Matin/).first()).toBeVisible();
});

test("les séquences g ouvrent les pages au clavier", async ({ page }) => {
  await page.keyboard.press("g");
  await page.keyboard.press("a");
  await expect(page).toHaveURL(/\/albums$/);
  await expect(page.getByRole("heading", { name: "Albums" })).toBeVisible();

  await page.keyboard.press("g");
  await page.keyboard.press("Shift+f");
  await expect(page).toHaveURL(/\/queue$/);
  await expect(page.getByRole("heading", { name: "File d'attente" })).toBeVisible();
});

test("mobile : onglets et navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/");
  await expect(page.locator(".tabs")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.locator(".tabs").getByRole("button", { name: "Recherche" }).click();
  await expect(page.getByRole("region", { name: "Palette de commandes" })).toBeVisible();
  await page.screenshot({ path: `${shots}/mobile-home.png` });
});
