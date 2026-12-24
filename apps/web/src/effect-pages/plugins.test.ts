// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { PluginDetailPage } from "./plugin-detail.ts";
import { PluginsPage } from "./plugins.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const samplePlugins = [
  {
    id: "tag-helper",
    name: "Assistant de tags",
    version: "1.0.0",
    description: "Normalise les genres et ambiances.",
    enabled: true,
    actions: [
      { name: "normalize", description: "Normaliser" },
      { name: "audit", description: "Auditer" },
    ],
  },
  {
    id: "custom/export",
    name: "Export personnalisé",
    version: "0.2.0",
    description: "",
    enabled: false,
    actions: [{ name: "run", description: "Exporter" }],
  },
  {
    id: "empty-actions",
    name: "Sans action",
    version: "0.1.0",
    description: "Aucune action déclarée",
    enabled: true,
    actions: [],
  },
];

const pluginList = (items: typeof samplePlugins) => ({
  items,
  total: items.length,
  limit: 20,
  offset: 0,
});

test("plugins: empty state and load error with retry", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const listSpy = vi
          .spyOn(api.plugins, "list")
          .mockRejectedValueOnce(
            new SonarApiError({
              status: 500,
              code: "network_error",
              detail: "offline",
              problem: {},
            }),
          )
          .mockResolvedValue(pluginList([]));

        const scene = yield* Scene.make(PluginsPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Extensions")).toBeVisible;
        yield* scene.expect(text("Impossible de charger les extensions.")).toBeVisible;

        yield* scene.click(role("button", { name: "Réessayer" }));
        expect(listSpy).toHaveBeenCalledTimes(2);
        yield* scene.expect(text("Aucune extension installée.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("plugins: list renders status chips, encoded hrefs and singular/plural action counts", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.plugins, "list").mockResolvedValue(pluginList(samplePlugins));

        const scene = yield* Scene.make(PluginsPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Assistant de tags")).toBeVisible;
        yield* scene.expect(text("Normalise les genres et ambiances. · 2 actions")).toBeVisible;
        yield* scene.expect(text("Export personnalisé")).toBeVisible;
        yield* scene.expect(text("1 action")).toBeVisible;

        const links = Array.from(scene.root.querySelectorAll("a"));
        expect(links.map((link) => link.getAttribute("href"))).toEqual([
          "/plugins/tag-helper",
          "/plugins/custom%2Fexport",
          "/plugins/empty-actions",
        ]);
        expect(scene.root.querySelectorAll('[data-kind="gen"]').length).toBe(2);
        expect(scene.root.querySelectorAll('[data-kind="ctx"]').length).toBe(1);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("plugin detail: unknown plugin shows empty state with link back to plugins", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.plugins, "list").mockResolvedValue(pluginList(samplePlugins));

        const scene = yield* Scene.make(PluginDetailPage({ pluginId: "unknown-id" }), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Extension introuvable ou désactivée.")).toBeVisible;
        yield* scene
          .expect(role("link", { name: "Toutes les extensions" }))
          .toHaveAttribute("href", "/plugins");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("plugin detail: load failure renders error and retry reloads plugin", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.plugins, "list")
          .mockRejectedValueOnce(
            new SonarApiError({ status: 500, code: "network_error", detail: "boom", problem: {} }),
          )
          .mockResolvedValue(pluginList(samplePlugins));

        const scene = yield* Scene.make(PluginDetailPage({ pluginId: "tag-helper" }), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Impossible de charger les extensions.")).toBeVisible;
        yield* scene.click(role("button", { name: "Réessayer" }));
        yield* scene.expect(text("Assistant de tags")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("plugin detail: picks action, edits JSON input, runs action and renders result or error", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.plugins, "list").mockResolvedValue(pluginList(samplePlugins));
        const actionSpy = vi
          .spyOn(api.plugins, "action")
          .mockResolvedValue({ ok: true, result: { updated: 3 } });

        const scene = yield* Scene.make(PluginDetailPage({ pluginId: "tag-helper" }), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Assistant de tags")).toBeVisible;
        yield* scene.expect(text("Normalise les genres et ambiances.")).toBeVisible;
        yield* scene.expect(text("Lancer une action")).toBeVisible;
        yield* scene.expect(label("Paramètres (JSON)")).toHaveValue("{}");

        yield* scene.select(role("combobox"), "audit");
        yield* scene.type(label("Paramètres (JSON)"), '{"dryRun":true}');
        yield* scene.click(role("button", { name: "Lancer" }));

        expect(actionSpy).toHaveBeenCalledWith({
          pluginId: "tag-helper",
          action: "audit",
          input: { dryRun: true },
        });
        yield* scene.expect(text("Résultat")).toBeVisible;
        yield* scene.expect(text(/"updated": 3/)).toBeVisible;

        yield* scene.type(label("Paramètres (JSON)"), "{not-json");
        yield* scene.click(role("button", { name: "Lancer" }));
        yield* scene
          .expect(role("alert"))
          .toHaveText("Les paramètres doivent être un objet JSON, par exemple {}.");

        yield* scene.type(label("Paramètres (JSON)"), "[1]");
        yield* scene.expect(role("alert")).toBeAbsent;
        yield* scene.click(role("button", { name: "Lancer" }));
        yield* scene
          .expect(role("alert"))
          .toHaveText("Les paramètres doivent être un objet JSON, par exemple {}.");
        expect(actionSpy).toHaveBeenCalledTimes(1);
        yield* scene.expect(text("Résultat")).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("plugin detail: scrobblers plugin renders scrobbler services panel without empty action form", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.plugins, "list").mockResolvedValue({
          items: [
            {
              id: "scrobblers",
              name: "Autres services de scrobble",
              version: "1.0.0",
              description: "Libre.fm, Maloja, Koito",
              enabled: true,
              actions: [],
            },
          ],
          total: 1,
          limit: 20,
          offset: 0,
        });
        vi.spyOn(api.scrobbles, "services").mockResolvedValue({
          items: [
            {
              pluginId: "scrobblers",
              scrobblerId: "librefm",
              name: "Libre.fm",
              description: "libre.fm",
              fields: ["username", "password"],
              selfHosted: false,
              available: true,
              connected: false,
              address: null,
              username: null,
              pendingScrobbles: 0,
              lastError: null,
            },
          ],
        });

        const scene = yield* Scene.make(PluginDetailPage({ pluginId: "scrobblers" }), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Autres services de scrobble")).toBeVisible;
        yield* scene.expect(text("Libre.fm")).toBeVisible;
        yield* scene.expect(role("button", { name: "Connecter Libre.fm" })).toBeVisible;
        yield* scene.expect(text("Lancer une action")).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("plugin detail: actionless plugin hides empty action form and points theme plugins to settings", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.plugins, "list").mockResolvedValue({
          items: [
            ...samplePlugins,
            {
              id: "midnight-synth",
              name: "Midnight Synth",
              version: "1.0.0",
              description: "Thème",
              enabled: true,
              actions: [],
              themes: [
                {
                  id: "synth-dark",
                  name: "Midnight Synth",
                  colorScheme: "dark",
                  tokens: { "--accent": "#ff6be6" },
                },
              ],
            },
          ],
          total: 4,
          limit: 20,
          offset: 0,
        });

        const emptyScene = yield* Scene.make(PluginDetailPage({ pluginId: "empty-actions" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* emptyScene.expect(text("Cette extension n'expose aucune action manuelle."))
          .toBeVisible;
        yield* emptyScene.expect(text("Lancer une action")).toBeAbsent;

        const themeScene = yield* Scene.make(PluginDetailPage({ pluginId: "midnight-synth" }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* themeScene.expect(text("Cette extension se configure dans les réglages."))
          .toBeVisible;
        yield* themeScene
          .expect(role("link", { name: "Ouvrir les réglages" }))
          .toHaveAttribute("href", "/settings");
        yield* themeScene.expect(text("Lancer une action")).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
