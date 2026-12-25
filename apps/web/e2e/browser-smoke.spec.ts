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

test("thème plugin recolore réellement le fond, le texte et un bouton actif, et laisse les jetons absents retomber sur le thème intégré", async ({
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
                  "--fg": "#f5ecff",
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
  const styles = await page.evaluate(() => {
    const active = document.querySelector('[data-theme-option="plugin:midnight-synth:synth-dark"]');
    const idle = document.querySelector('[data-theme-option="sonar-dark"]');
    return {
      bodyBg: getComputedStyle(document.body).backgroundColor,
      bodyFg: getComputedStyle(document.body).color,
      activeBorder: active ? getComputedStyle(active).borderTopColor : "",
      idleSurface: idle ? getComputedStyle(idle).backgroundColor : "",
    };
  });
  expect(styles.bodyBg).toBe("rgb(14, 8, 26)");
  expect(styles.bodyFg).toBe("rgb(245, 236, 255)");
  expect(styles.activeBorder).toBe("rgb(255, 107, 230)");
  // --surface-2 is omitted by the plugin theme and falls back to sonar-dark (#171a1f)
  expect(styles.idleSurface).toBe("rgb(23, 26, 31)");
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
