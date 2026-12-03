import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
});

test("parcours complet sans souris sur la file et réorganisation par glisser-déposer", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Morceaux" }).first().click();
  const firstPlay = page.getByRole("button", { name: /Lire / }).first();
  await expect(firstPlay).toBeVisible();

  await firstPlay.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".player")).toBeVisible();

  const queueLink = page.getByRole("link", { name: "File d'attente" }).first();
  if ((await queueLink.count()) > 0) {
    await queueLink.focus();
    await page.keyboard.press("Enter");
  } else {
    await page.goto("/queue");
  }
  await expect(page).toHaveURL(/\/queue$/);

  const upNextList = page.getByRole("region", { name: /À suivre/ }).getByRole("list");
  const rows = upNextList.getByRole("listitem");
  await expect(rows.first()).toBeVisible();

  const beforeFirst = await rows.nth(0).getAttribute("data-queue-title");
  const beforeSecond = await rows.nth(1).getAttribute("data-queue-title");
  expect(beforeFirst).toBeTruthy();
  expect(beforeSecond).toBeTruthy();
  expect(beforeFirst).not.toBe(beforeSecond);

  await rows.nth(0).focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(rows.nth(0)).toHaveAttribute("data-queue-title", beforeSecond ?? "");
  await expect(rows.nth(1)).toHaveAttribute("data-queue-title", beforeFirst ?? "");

  await rows.nth(1).dragTo(rows.nth(0));
  await expect(rows.nth(0)).toHaveAttribute("data-queue-title", beforeFirst ?? "");
  await expect(rows.nth(1)).toHaveAttribute("data-queue-title", beforeSecond ?? "");
});
