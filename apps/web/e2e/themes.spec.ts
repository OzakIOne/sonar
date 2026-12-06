import { expect, test, type Page } from "@playwright/test";

const signInOwner = async (page: Page): Promise<void> => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL("/");
};

test("bascule de thème intégré persistée après rechargement + thème et encart UI via plugin", async ({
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
            description: "Custom theme and UI widget",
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
            ui: {
              css: ".rail-brand { letter-spacing: 0.14em; }",
              slots: [
                {
                  slot: "sidebar.footer",
                  title: "Synth Widget",
                  body: "Injected by plugin",
                  badge: "Plugin",
                  href: "/settings",
                },
              ],
            },
          },
        ],
        total: 1,
        limit: 1,
        offset: 0,
      }),
    });
  });

  await signInOwner(page);

  await expect(page.getByText("Synth Widget")).toBeVisible();

  await page.goto("/settings");
  const lightButton = page.locator('[data-theme-option="sonar-light"]');
  await expect(lightButton).toBeVisible();
  await lightButton.click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "sonar-light");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "sonar-light");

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

  await page.locator(".theme-ui-plugin-list").getByRole("button", { name: "Désactiver" }).click();
  await expect(page.getByText("Synth Widget")).toBeHidden();
});
