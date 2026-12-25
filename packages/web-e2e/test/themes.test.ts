import { theme } from "@sonar/web/testing";
import { Effect } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  mountSonarApp,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

let backend: SonarBackend;
let app: AppSession;

beforeEach(async () => {
  backend = await startSonarBackend();
  app = await mountSonarApp(backend, { url: "/login" });
});

afterEach(async () => {
  await app.dispose();
  await backend.dispose();
});

test("bascule de thème intégré persistée après rechargement + thème et encart UI via plugin", async () => {
  app.jar.intercept(
    (url) => url.pathname === "/api/v1/plugins",
    async () =>
      Response.json({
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
  );

  await app.signIn();
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Synth Widget")).toExist()),
  );

  await app.goto("/settings");
  const lightButton = Locator.attr("data-theme-option", "sonar-light");
  await app.waitFor(() => Effect.runPromise(app.play().expect(lightButton).toExist()));
  await Effect.runPromise(app.play().click(lightButton));
  expect(theme.state().resolvedId).toBe("sonar-light");

  await app.reload();
  await app.waitFor(() => Effect.runPromise(app.play().expect(lightButton).toExist()));
  expect(theme.state().resolvedId).toBe("sonar-light");

  const pluginThemeButton = Locator.attr("data-theme-option", "plugin:midnight-synth:synth-dark");
  await app.waitFor(() => Effect.runPromise(app.play().expect(pluginThemeButton).toExist()));
  await Effect.runPromise(app.play().click(pluginThemeButton));
  expect(theme.state().resolvedId).toBe("plugin:midnight-synth:synth-dark");

  await Effect.runPromise(
    app
      .play()
      .click(
        Locator.inside(
          Locator.className("theme-ui-plugin-list"),
          HtmlLocator.role("switch", { name: "Midnight Synth" }),
        ),
      ),
  );
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Synth Widget")).toBeAbsent()),
  );
});
