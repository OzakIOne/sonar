import { expect, test } from "@playwright/test";

import { signIn } from "./helpers.ts";

test("export bibliothèque déclenche un vrai téléchargement navigateur", async ({ page }) => {
  await page.goto("/login");
  await signIn(page);
  await page.goto("/settings");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter" }).click();
  expect((await downloadPromise).suggestedFilename()).toContain("sonar-export");
});

test("thème plugin injecte réellement la variable CSS --accent dans le moteur CSS", async ({
  page,
}) => {
  await page.route("**/api/v1/plugins", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        items: [
          {
            id: "midnight-synth",
            name: "Midnight Synth",
            version: "1.0.0",
            description: "Custom theme",
            enabled: true,
            actions: [],
            themes: [
              {
                id: "synth-dark",
                name: "Midnight Synth",
                colorScheme: "dark",
                themeColor: "#0e081a",
                tokens: {
                  "--surface-0": "#0e081a",
                  "--surface-2": "#1e1336",
                  "--accent": "#ff6be6",
                },
              },
            ],
          },
        ],
        total: 1,
        limit: 1,
        offset: 0,
      }),
    });
  });

  await page.goto("/login");
  await signIn(page);
  await page.goto("/settings");
  const pluginThemeButton = page.locator('[data-theme-option="plugin:midnight-synth:synth-dark"]');
  await expect(pluginThemeButton).toBeVisible();
  await pluginThemeButton.click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme",
    "plugin:midnight-synth:synth-dark",
  );
  const accent = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
  );
  expect(accent).toBe("#ff6be6");
});

test("confirmer une composition IME Chromium ne valide pas la recherche récente", async ({
  page,
}) => {
  await page.goto("/login");
  await signIn(page);
  await page.goto("/library");
  const search = page.getByRole("searchbox", { name: "Recherche", exact: true });
  const recent = page.getByRole("region", { name: "Recherches récentes" });
  const terms = recent.getByRole("list").getByRole("button");
  const query = () => new URL(page.url()).searchParams.get("q");

  const cdp = await page.context().newCDPSession(page);
  try {
    await search.focus();
    await cdp.send("Input.imeSetComposition", { text: "よる", selectionStart: 2, selectionEnd: 2 });
    await expect.poll(query).toBe("よる");
    await search.press("Enter");
    await cdp.send("Input.insertText", { text: "夜" });
    await expect(search).toHaveValue("夜");
    await expect.poll(query).toBe("夜");
    await expect(recent).toHaveCount(0);
  } finally {
    await cdp.detach();
  }

  await search.evaluate((input) => {
    if (!(input instanceof HTMLInputElement)) return;
    input.value = "夜空";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 229, bubbles: true }),
    );
    input.form?.requestSubmit();
    input.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));
  });
  await expect(search).toHaveValue("夜空");
  await expect.poll(query).toBe("夜空");
  await expect(recent).toHaveCount(0);
  await search.press("Enter");
  await expect(terms).toHaveText(["夜空"]);
});

test.describe("géométrie CSS mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("onglets sans débordement horizontal, cible tactile >= 40 px et feuille plein écran", async ({
    page,
  }) => {
    await page.goto("/login");
    await signIn(page);
    await expect(page.locator(".tabs")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

    await page.locator(".tabs").getByRole("link", { name: "Bibliothèque" }).click();
    await expect(page.getByRole("heading", { name: "Morceaux" })).toBeVisible();
    await page.getByRole("button", { name: /Lire / }).first().click();

    const mini = page.locator(".player-mini");
    await expect(mini).toBeVisible();
    const play = mini.getByRole("button", { name: "Pause" });
    const box = await play.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(40);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);

    await mini.locator(".player-mini-open").click();
    const sheet = page.locator(".player-sheet");
    await expect(sheet).toBeVisible();
    const sheetBox = await sheet.boundingBox();
    const viewport = page.viewportSize();
    expect(sheetBox?.width ?? 0).toBeGreaterThan((viewport?.width ?? 0) * 0.9);
  });
});
