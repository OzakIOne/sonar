import { expect, test } from "@playwright/test";

import { signIn } from "./helpers.ts";

test("un lien de partage public rend une page HTML avec métadonnées Open Graph sans connexion", async ({
  page,
  browser,
}) => {
  await page.goto("/login");
  await signIn(page);

  await page.getByRole("link", { name: "Morceaux" }).first().click();
  const moreButton = page.getByRole("button", { name: /Plus d'actions pour / }).first();
  await expect(moreButton).toBeVisible();
  await moreButton.click();

  const shareResponsePromise = page.waitForResponse(
    (response) =>
      response.url().includes("/api/v1/shares") && response.request().method() === "POST",
  );
  await page.getByRole("menuitem", { name: "Partager le lien public" }).click();
  const shareResponse = await shareResponsePromise;
  expect(shareResponse.status()).toBe(201);
  const raw: unknown = await shareResponse.json();
  const sharePath =
    typeof raw === "object" && raw !== null && "path" in raw && typeof raw.path === "string"
      ? raw.path
      : "";
  expect(sharePath).toMatch(/^\/share\/[A-Za-z0-9_-]+$/);
  await expect(page.getByText(/Lien public créé/)).toBeVisible();

  const shareUrl = new URL(sharePath, page.url()).toString();
  const anonymousContext = await browser.newContext();
  try {
    const publicPage = await anonymousContext.newPage();
    const response = await publicPage.goto(shareUrl);
    expect(response?.status()).toBe(200);
    await expect(publicPage.locator('meta[property="og:type"]')).toHaveAttribute(
      "content",
      "music.song",
    );
    const ogTitle = await publicPage.locator('meta[property="og:title"]').getAttribute("content");
    expect(ogTitle?.length ?? 0).toBeGreaterThan(0);
    await expect(publicPage.getByRole("heading", { level: 1 })).toHaveText(ogTitle ?? "");
    await expect(publicPage.getByText("Partagé via Sonar")).toBeVisible();
  } finally {
    await anonymousContext.close();
  }
});
