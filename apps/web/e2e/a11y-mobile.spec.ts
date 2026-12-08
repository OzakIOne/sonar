import { test } from "@playwright/test";

import { expectNoSeriousViolations, signIn } from "./helpers.ts";

test.use({ viewport: { width: 390, height: 780 } });

test("accessibilité mobile : accueil, bibliothèque et hors-ligne", async ({ page }) => {
  await page.goto("/login");
  await signIn(page);

  for (const path of ["/", "/library", "/offline"]) {
    await page.goto(path);
    await expectNoSeriousViolations(page, path);
  }
});
