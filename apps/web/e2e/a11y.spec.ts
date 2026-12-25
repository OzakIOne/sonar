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

test("accessibilité de l'écran de connexion", async ({ page }) => {
  await page.goto("/login");
  await page.evaluate(() => document.querySelectorAll("input").forEach((input) => input.blur()));
  await expectNoSeriousViolations(page, "/login");
});

test("accessibilité des pages authentifiées et du détail d'album", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/login");
  await signIn(page);

  for (const path of pages) {
    await page.goto(path);
    await expectNoSeriousViolations(page, path);
  }

  await page.goto("/albums");
  await page.locator(".album-tile a").first().click();
  await expect(page.getByText(/Tags de l'album/)).toBeVisible();
  await expectNoSeriousViolations(page, "détail d'album");
});
