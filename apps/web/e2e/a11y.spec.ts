import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const pages = [
  "/",
  "/albums",
  "/artists",
  "/tags",
  "/playlists",
  "/queue",
  "/history",
  "/recap",
  "/query",
  "/discover",
  "/offline",
  "/imports",
  "/settings",
];

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
});

test("accessibilité de l'écran de connexion", async ({ page }) => {
  await page.goto("/login");
  await page.evaluate(() => document.querySelectorAll("input").forEach((input) => input.blur()));
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === "critical" || violation.impact === "serious",
  );
  expect(
    serious,
    JSON.stringify(
      serious.map((item) => ({ id: item.id, nodes: item.nodes.map((node) => node.target) })),
    ),
  ).toEqual([]);
});

test("accessibilité du détail d'album", async ({ page }) => {
  await page.goto("/albums");
  await page.locator(".album-tile a").first().click();
  await expect(page.getByText(/Tags de l'album/)).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = results.violations.filter(
    (violation) => violation.impact === "critical" || violation.impact === "serious",
  );
  expect(
    serious,
    JSON.stringify(
      serious.map((item) => ({ id: item.id, nodes: item.nodes.map((node) => node.target) })),
    ),
  ).toEqual([]);
});

for (const path of pages) {
  test(`accessibilité ${path}`, async ({ page }) => {
    await page.goto(path);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = results.violations.filter(
      (violation) => violation.impact === "critical" || violation.impact === "serious",
    );
    expect(serious).toEqual([]);
  });
}
