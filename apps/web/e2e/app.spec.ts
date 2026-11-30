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

test("la recherche d’accueil ouvre la bibliothèque au clavier", async ({ page }) => {
  const search = page.getByRole("searchbox", { name: "Recherche" });
  await search.fill("nuit");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/library\?q=nuit/);
  await expect(page.getByText(/Nuit Blanche/).first()).toBeVisible();
});

test("bibliothèque, recherche et lecture", async ({ page }) => {
  await page.getByRole("link", { name: "Bibliothèque" }).first().click();
  await expect(page.getByRole("heading", { name: "Bibliothèque" })).toBeVisible();
  await expect(page.getByText(/12 pistes/)).toBeVisible();
  await page.screenshot({ path: `${shots}/library.png`, fullPage: false });

  await page.getByRole("searchbox").fill("nuit");
  await expect(page.getByText(/Nuit Blanche/).first()).toBeVisible();

  const play = page.getByRole("button", { name: /Lire / }).first();
  await play.click();
  await expect(page.locator(".player")).toBeVisible();
  const title = await page.locator(".player .title span").innerText();
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.metadata?.title)).toBe(title);
  await page.screenshot({ path: `${shots}/player.png` });

  await page.getByRole("link", { name: "File d'attente" }).first().click();
  await expect(page.getByRole("heading", { name: "File d'attente" })).toBeVisible();
  await expect(page.locator(".player .title span")).toHaveText(title);
  await expect.poll(() => page.evaluate(() => navigator.mediaSession.metadata?.title)).toBe(title);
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

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter la bibliothèque" }).click();
  expect((await download).suggestedFilename()).toContain("sonar-export");
});

test("tags : création puis application à un album", async ({ page }) => {
  await page.getByRole("link", { name: "Tags" }).first().click();
  await expect(page.getByRole("heading", { name: "Tags" })).toBeVisible();
  const create = page.locator("form").filter({ hasText: "Nouveau tag" });
  const facet = create.getByRole("combobox", { name: "Facette" });
  await facet.selectOption("bpm");
  await expect(facet).toHaveValue("bpm");
  await expect(facet).toHaveCSS("appearance", "base-select");
  await facet.selectOption("custom");
  await create.getByPlaceholder("slug").fill(`e2e-${Date.now()}`);
  await create.getByPlaceholder("nom").fill("E2E Album");
  await create.getByPlaceholder("nom").press("Enter");
  await expect(page.getByText(/E2E Album/).first()).toBeVisible();

  await page.getByRole("link", { name: "Albums" }).first().click();
  await page.locator(".card").first().click();
  await expect(page.getByText(/Tags de l'album/)).toBeVisible();
  const panel = page.locator(".tag-panel").first();
  await panel.getByRole("combobox").selectOption({ label: "custom · E2E Album" });
  await panel.getByRole("button", { name: "Ajouter" }).click();
  await panel.getByRole("button", { name: "Enregistrer" }).click();
  await expect(panel.getByText(/Tags enregistrés/)).toBeVisible();
  await expect(panel.getByText(/E2E Album/).first()).toBeVisible();
  await page.screenshot({ path: `${shots}/album-tags.png` });
});

test("playlists : règle dans l'inspecteur, aperçu et pin", async ({ page }) => {
  await page.getByRole("link", { name: "Playlists" }).first().click();
  await expect(page.getByRole("heading", { name: "Playlists" })).toBeVisible();
  const create = page.locator("form.create-playlist");
  await create.getByPlaceholder("Nom de la playlist").fill("E2E Auto");
  await create.getByRole("combobox").selectOption("auto");
  await create.getByPlaceholder("règle DSL (auto/hybride)").fill("sort:title");
  await create.getByPlaceholder("règle DSL (auto/hybride)").press("Enter");
  await expect(page.getByText("E2E Auto")).toBeVisible();

  await page.getByRole("link", { name: /E2E Auto/ }).click();
  await expect(page.getByRole("heading", { name: "E2E Auto" })).toBeVisible();
  const inspector = page.locator(".inspector");
  await expect(inspector.getByText("E2E Auto")).toBeVisible();
  await inspector.getByLabel("Règle DSL").fill("sort:-playCount");
  await inspector.getByRole("button", { name: "Enregistrer" }).click();
  await expect(inspector.getByText("Règle enregistrée.")).toBeVisible();

  await inspector.getByRole("button", { name: "Aperçu" }).click();
  await expect(inspector.getByText(/non enregistré/)).toBeVisible();

  await page.getByRole("button", { name: "Pin" }).first().click();
  await expect(inspector.getByText(/pin ·/)).toBeVisible();
  await page.screenshot({ path: `${shots}/playlist-rule.png` });
});

test("hors-ligne : téléchargement puis lecture sans réseau", async ({ page, context }) => {
  await page.getByRole("link", { name: "Bibliothèque" }).first().click();
  await expect(page.getByRole("heading", { name: "Bibliothèque" })).toBeVisible();
  const first = page.locator(".row").first();
  const expectedTitle = await first.locator(".title span").first().innerText();
  const download = first.locator("button.download");
  await download.click();
  await expect(download).toHaveText("✓");

  await context.setOffline(true);
  try {
    await first.getByRole("button", { name: /Lire / }).click();
    await expect(page.locator(".player .title span").first()).toHaveText(expectedTitle);
    const title = await page.evaluate(() => navigator.mediaSession.metadata?.title ?? "");
    expect(title).toBe(expectedTitle);
    await page.screenshot({ path: `${shots}/offline-player.png` });
  } finally {
    await context.setOffline(false);
  }

  await page.getByRole("link", { name: "Hors-ligne" }).first().click();
  await expect(page.getByRole("heading", { name: "Hors-ligne" })).toBeVisible();
  await expect(page.getByText(/utilisés/)).toBeVisible();
  await page.screenshot({ path: `${shots}/offline.png` });
});

test("plugins : liste et page d'exemple", async ({ page }) => {
  await page.getByRole("link", { name: "Plugins" }).first().click();
  await expect(page.getByRole("heading", { name: "Plugins" })).toBeVisible();
  await expect(page.getByText("Listening stats")).toBeVisible();
  await page.screenshot({ path: `${shots}/plugins.png` });

  await page.getByRole("link", { name: /Listening stats/ }).click();
  await expect(page.getByRole("heading", { name: "Listening stats" })).toBeVisible();
  await expect(page.getByText("Écoutes enregistrées")).toBeVisible();
  await page.getByRole("button", { name: "Réinitialiser" }).click();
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
  await page.getByRole("link", { name: "Bibliothèque" }).first().click();
  await expect(page.getByText(/12 pistes/)).toBeVisible();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByLabel("Identifiant")).toBeVisible();
  await page.goto("/library");
  await expect(page.getByText(/12 pistes/)).toHaveCount(0);
});

test("la bibliothèque garde le focus et l'URL quand on tape une recherche", async ({ page }) => {
  await page.getByRole("link", { name: "Bibliothèque" }).first().click();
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
});

test("mobile : onglets et navigation", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto("/");
  await expect(page.locator(".tabs")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
  await expect(page.getByRole("searchbox", { name: "Recherche" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Chercher" })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: `${shots}/mobile-home.png` });
});
