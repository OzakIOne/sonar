import { expect, test } from "@playwright/test";

import { expectNoSeriousViolations, signIn } from "./helpers.ts";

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
  await signIn(page);
});

test("accessibilité de l'écran de connexion", async ({ page }) => {
  await page.goto("/login");
  await page.evaluate(() => document.querySelectorAll("input").forEach((input) => input.blur()));
  await expectNoSeriousViolations(page, "/login");
});

test("accessibilité du détail d'album", async ({ page }) => {
  await page.goto("/albums");
  await page.locator(".album-tile a").first().click();
  await expect(page.getByText(/Tags de l'album/)).toBeVisible();
  await expectNoSeriousViolations(page, "détail d'album");
});

for (const path of pages) {
  test(`accessibilité ${path}`, async ({ page }) => {
    await page.goto(path);
    await expectNoSeriousViolations(page, path);
  });
}
