import { Command, Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { PluginDetailPage } from "./plugin-detail.ts";
import { PluginsPage } from "./plugins.ts";
import { ApiFailure } from "./queries.ts";

type PluginDetailMsg = Component.Message<typeof PluginDetailPage>;

const RetryPlugins = Command.make("sonar/web/RetryPlugins", {}, () =>
  Effect.succeed(Component.noop),
);
const RetryPluginDetail = Command.make("sonar/web/RetryPluginDetail", {}, () =>
  Effect.succeed(Component.noop),
);
const RunPluginAction = Command.make("sonar/web/RunPluginAction", {}, () =>
  Effect.succeed<PluginDetailMsg>({ _tag: "SucceededRunAction", result: "" }),
);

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

const emptyPluginList = pluginList([]);

test("plugins: empty state and load error with retry", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PluginsPage, {});
        s.loaded("plugins", emptyPluginList)
          .expect(Locator.text("Extensions"))
          .toExist()
          .expect(Locator.text("Aucune extension installée."))
          .toExist();

        s.loadFailed(
          "plugins",
          new ApiFailure({ code: "network_error", detail: "offline", status: 0 }),
        )
          .expect(Locator.text("Impossible de charger les extensions."))
          .toExist()
          .click(HtmlLocator.role("button", { name: "Réessayer" }))
          .expectExact(RetryPlugins)
          .resolve(RetryPlugins, Component.noop)
          .loaded("plugins", emptyPluginList)
          .expect(Locator.text("Aucune extension installée."))
          .toExist();
      }),
    ),
  );
});

test("plugins: list renders status chips, encoded hrefs and singular/plural action counts", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PluginsPage, {});
        s.loaded("plugins", pluginList(samplePlugins))
          .expect(Locator.text("Assistant de tags"))
          .toExist()
          .expect(Locator.text("Normalise les genres et ambiances. · 2 actions"))
          .toExist()
          .expect(Locator.text("Export personnalisé"))
          .toExist()
          .expect(Locator.text("1 action"))
          .toExist()
          .expect(Locator.attr("href", "/plugins/tag-helper"))
          .toExist()
          .expect(Locator.attr("href", "/plugins/custom%2Fexport"))
          .toExist()
          .expect(Locator.text("Active"))
          .toHaveCount(2)
          .expect(Locator.text("Désactivée"))
          .toHaveCount(1)
          .expect(Locator.attr("data-kind", "gen"))
          .toHaveCount(2)
          .expect(Locator.attr("data-kind", "ctx"))
          .toHaveCount(1);
      }),
    ),
  );
});

test("plugin detail: unknown plugin shows empty state with link back to plugins", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PluginDetailPage, { pluginId: "unknown-id" });
        s.loaded("plugins", pluginList(samplePlugins))
          .expect(Locator.text("Extension introuvable ou désactivée."))
          .toExist()
          .expect(Locator.attr("href", "/plugins"))
          .toExist()
          .expect(Locator.text("Toutes les extensions"))
          .toExist();
      }),
    ),
  );
});

test("plugin detail: load failure renders error and retry dispatches RetryPluginDetail", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PluginDetailPage, { pluginId: "tag-helper" });
        s.loadFailed(
          "plugins",
          new ApiFailure({ code: "network_error", detail: "boom", status: 500 }),
        )
          .expect(Locator.text("Impossible de charger les extensions."))
          .toExist()
          .click(HtmlLocator.role("button", { name: "Réessayer" }))
          .expectExact(RetryPluginDetail)
          .resolve(RetryPluginDetail, Component.noop)
          .loaded("plugins", pluginList(samplePlugins))
          .expect(Locator.text("Assistant de tags"))
          .toExist();
      }),
    ),
  );
});

test("plugin detail: picks action, edits JSON input, runs action and renders result or error", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PluginDetailPage, { pluginId: "tag-helper" });
        s.loaded("plugins", pluginList(samplePlugins))
          .expect(Locator.text("Assistant de tags"))
          .toExist()
          .expect(Locator.text("Normalise les genres et ambiances."))
          .toExist()
          .expect(Locator.text("Lancer une action"))
          .toExist()
          .expect(HtmlLocator.label("Paramètres (JSON)"))
          .toHaveValue("{}");

        expect(s.subscriptions).toEqual([]);

        s.change(Locator.tag("select"), "audit")
          .type(HtmlLocator.label("Paramètres (JSON)"), '{"dryRun":true}')
          .click(HtmlLocator.role("button", { name: "Lancer" }))
          .expectExact(RunPluginAction);

        expect(s.subscriptions).toEqual(['sonar/guarded-block:"plugin-detail:tag-helper"']);
        expect(s.pending[0]?.command.args).toEqual({
          pluginId: "tag-helper",
          action: "audit",
          input: '{"dryRun":true}',
        });
        s.expect(HtmlLocator.role("button", { name: "Lancer" })).toBeDisabled();

        s.resolve(RunPluginAction, {
          _tag: "SucceededRunAction",
          result: '{\n  "updated": 3\n}',
        })
          .expect(Locator.text("Résultat"))
          .toExist()
          .expect(Locator.text('"updated": 3'))
          .toExist();

        s.click(HtmlLocator.role("button", { name: "Lancer" }))
          .expectExact(RunPluginAction)
          .resolve(RunPluginAction, {
            _tag: "FailedRunAction",
            message: "Les paramètres ne sont pas du JSON valide.",
          })
          .expect(HtmlLocator.role("alert"))
          .toHaveText("Les paramètres ne sont pas du JSON valide.")
          .expect(Locator.text("Résultat"))
          .toBeAbsent();
      }),
    ),
  );
});

test("plugin detail story: DiscardedDraft resets input and removes navigation guard, and plugin without actions does not run", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PluginDetailPage, { pluginId: "empty-actions" });
        s.loaded("plugins", pluginList(samplePlugins));

        s.send({ _tag: "UpdatedInput", input: '{"x":1}' }).expectNone();
        expect(s.subscriptions).toEqual(['sonar/guarded-block:"plugin-detail:empty-actions"']);

        s.send({ _tag: "ClickedRun" }).expectNone();

        s.send({ _tag: "DiscardedDraft" }).expectNone();
        expect(s.model.input).toBe("{}");
        expect(s.subscriptions).toEqual([]);
      }),
    ),
  );
});
