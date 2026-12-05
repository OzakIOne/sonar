import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const member = {
  username: `lea-${Date.now().toString(36)}`,
  displayName: "Léa",
  password: "mot de passe provisoire",
};
const ownerPlaylist = "Mix privé du propriétaire";

const signIn = async (page: Page, credentials: { username: string; password: string }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill(credentials.username);
  await page.getByLabel("Mot de passe").fill(credentials.password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

test("le propriétaire gère un compte famille isolé de ses données", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signIn(page, { username: "owner", password: "correct horse" });

  await page.goto("/playlists");
  await page.getByLabel("Nom de la nouvelle playlist").fill(ownerPlaylist);
  await page.getByRole("button", { name: "Créer", exact: true }).click();
  await expect(page.getByRole("heading", { name: ownerPlaylist })).toBeVisible();

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Réglages" })).toBeVisible({ timeout: 30_000 });
  const family = page.getByRole("region", { name: "Famille" });
  await expect(family).toBeVisible();
  await family.getByLabel("Identifiant").fill(member.username);
  await family.getByLabel("Nom affiché (facultatif)").fill(member.displayName);
  await family.getByLabel("Mot de passe provisoire").fill(member.password);
  await family.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page.getByText("Compte de Léa créé.")).toBeVisible();
  const accounts = family.getByRole("list", { name: "Comptes" });
  await expect(accounts.getByText(`@${member.username}`, { exact: false })).toBeVisible();

  const settingsAudit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  expect(
    settingsAudit.violations.filter(
      (violation) => violation.impact === "critical" || violation.impact === "serious",
    ),
  ).toEqual([]);

  const memberContext = await browser.newContext();
  try {
    const memberPage = await memberContext.newPage();
    const accountRequests: Array<string> = [];
    memberPage.on("request", (request) => {
      if (new URL(request.url()).pathname.includes("/api/v1/users"))
        accountRequests.push(request.url());
    });
    await signIn(memberPage, member);

    await memberPage.goto("/library");
    await expect(memberPage.getByRole("button", { name: /Lire / }).first()).toBeVisible();

    await memberPage.goto("/playlists");
    await expect(memberPage.getByRole("heading", { name: "Playlists" })).toBeVisible();
    await expect(memberPage.getByText(ownerPlaylist)).toHaveCount(0);

    await memberPage.goto("/settings");
    await expect(memberPage.getByRole("heading", { name: "Réglages" })).toBeVisible({
      timeout: 30_000,
    });
    await expect(memberPage.getByRole("heading", { name: "Lecture", exact: true })).toBeVisible();
    await expect(memberPage.getByRole("region", { name: "Famille" })).toHaveCount(0);
    await expect(memberPage.getByRole("button", { name: "Exporter" })).toHaveCount(0);
    expect(accountRequests).toEqual([]);
    expect((await memberPage.request.get("/sonar-api/api/v1/users")).status()).toBe(403);
    expect((await memberPage.request.get("/sonar-api/api/v1/auth/me")).status()).toBe(200);

    await family.getByRole("button", { name: "Supprimer le compte de Léa" }).click();
    await page.getByRole("button", { name: "Supprimer définitivement" }).click();
    await expect(page.getByText("Compte de Léa supprimé.")).toBeVisible();
    await expect(accounts.getByText(`@${member.username}`, { exact: false })).toHaveCount(0);

    expect((await memberPage.request.get("/sonar-api/api/v1/auth/me")).status()).toBe(401);
    await memberPage.reload();
    await expect(memberPage.getByText("Tu n'es pas connecté sur cet appareil.")).toBeVisible({
      timeout: 30_000,
    });
  } finally {
    await memberContext.close();
  }

  await page.goto("/playlists");
  await expect(page.getByText(ownerPlaylist)).toBeVisible();
});
