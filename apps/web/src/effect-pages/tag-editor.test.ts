// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { TagEditor, unsaved } from "./tag-editor.ts";
import { ToastRegion } from "./toast-region.ts";

const tagList = <Item>(items: Item[]) => ({
  items,
  total: items.length,
  limit: 200,
  offset: 0,
});

const assertions = <Item>(items: Item[]) => ({
  items,
  total: items.length,
  limit: 200,
  offset: 0,
});

const tag = (id: string, name = id.toUpperCase()) => ({
  id,
  facet: "genre" as const,
  slug: id,
  name,
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: [],
  aliases: [],
  createdAt: "",
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("unsaved helper compares manual and saved entries", () => {
  expect(
    unsaved({
      manual: [{ tagId: "t1", value: null }],
      saved: [{ tagId: "t1", value: null }],
    }),
  ).toBe(false);
  expect(
    unsaved({
      manual: [
        { tagId: "t1", value: null },
        { tagId: "t2", value: null },
      ],
      saved: [{ tagId: "t1", value: null }],
    }),
  ).toBe(true);
});

test("tag editor loads existing manual tags and adds a tag on pick", async () => {
  let currentItems = [
    {
      tag: tag("t1", "Chill"),
      value: null,
      source: "manual" as const,
      inherited: false,
      via: null,
    },
    { tag: tag("t2", "Auto"), value: null, source: "auto" as const, inherited: false, via: null },
    {
      tag: tag("t3", "Synthwave"),
      value: null,
      source: "manual" as const,
      inherited: true,
      via: { type: "album" as const, id: "al1" },
    },
  ];
  vi.spyOn(api.tags, "forTrack").mockImplementation(async () => assertions(currentItems));
  vi.spyOn(api.tags, "list").mockResolvedValue(
    tagList([tag("t1", "Chill"), tag("t2", "Auto"), tag("t3", "Synthwave")]),
  );
  const replaceSpy = vi.spyOn(api.tags, "replaceForTrack").mockImplementation(async () => {
    currentItems = [
      {
        tag: tag("t1", "Chill"),
        value: null,
        source: "manual" as const,
        inherited: false,
        via: null,
      },
      {
        tag: tag("t2", "Auto"),
        value: null,
        source: "manual" as const,
        inherited: false,
        via: null,
      },
    ];
    return assertions(currentItems);
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(
          h.div(TagEditor({ target: { type: "track", id: "tr1" } }), ToastRegion()),
          { layers: [toastsLayer, QueryClient.layer] },
        );

        yield* scene.expect(role("button", { name: "Retirer Chill" })).toBeVisible;
        yield* scene.click(role("combobox", { name: "Ajouter un tag" }));
        yield* scene.click(role("option", { name: /Auto/ }));

        expect(replaceSpy).toHaveBeenCalledWith("tr1", [
          { tagId: "t1", value: null },
          { tagId: "t2", value: null },
        ]);
        yield* scene.expect(role("button", { name: "Retirer Auto" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tag editor removes in one gesture and rolls back with danger toast on failure", async () => {
  vi.spyOn(api.tags, "forAlbum").mockResolvedValue(
    assertions([
      { tag: tag("t1", "Chill"), value: null, source: "manual", inherited: false, via: null },
    ]),
  );
  vi.spyOn(api.tags, "list").mockResolvedValue(tagList([tag("t1", "Chill"), tag("t2", "Fête")]));
  vi.spyOn(api.tags, "replaceForAlbum").mockRejectedValueOnce(new Error("fail"));

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(
          h.div(TagEditor({ target: { type: "album", id: "al1" } }), ToastRegion()),
          { layers: [toastsLayer, QueryClient.layer] },
        );

        yield* scene.click(role("button", { name: "Retirer Chill" }));
        yield* scene.expect(role("button", { name: "Retirer Chill" })).toBeVisible;
        yield* scene.expect(text("Les tags n'ont pas pu être enregistrés. Rien n'a changé."))
          .toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tag editor preserves valued manual tags and displays the value", async () => {
  const energy = {
    ...tag("t1", "Énergie"),
    facet: "energie" as const,
    valueType: "number" as const,
  };
  const chill = tag("t2", "Chill");

  vi.spyOn(api.tags, "forTrack").mockResolvedValue(
    assertions([{ tag: energy, value: 4, source: "manual", inherited: false, via: null }]),
  );
  vi.spyOn(api.tags, "list").mockResolvedValue(tagList([energy, chill]));
  const replaceSpy = vi.spyOn(api.tags, "replaceForTrack").mockResolvedValue(
    assertions([
      { tag: energy, value: 4, source: "manual", inherited: false, via: null },
      { tag: chill, value: null, source: "manual", inherited: false, via: null },
    ]),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagEditor({ trackId: "tr1" }), {
          layers: [toastsLayer, QueryClient.layer],
        });

        yield* scene.expect(text("Énergie · 4")).toBeVisible;
        yield* scene.click(role("combobox", { name: "Ajouter un tag" }));
        yield* scene.click(role("option", { name: /Chill/ }));

        expect(replaceSpy).toHaveBeenCalledWith("tr1", [
          { tagId: "t1", value: 4 },
          { tagId: "t2", value: null },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tag editor shows error and disables combobox when loading assertions fails", async () => {
  vi.spyOn(api.tags, "forTrack").mockRejectedValue(new Error("offline"));
  vi.spyOn(api.tags, "list").mockResolvedValue(tagList([tag("t1", "Chill")]));

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagEditor({ trackId: "tr1" }), {
          layers: [toastsLayer, QueryClient.layer],
        });

        yield* scene.expect(text("Impossible de charger les tags.")).toBeVisible;
        yield* scene.expect(role("combobox", { name: "Ajouter un tag" })).toBeDisabled;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tag editor disables picker and shows empty catalog hint when no tags exist", async () => {
  vi.spyOn(api.tags, "forTrack").mockResolvedValue(assertions([]));
  vi.spyOn(api.tags, "list").mockResolvedValue(tagList([]));

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagEditor({ trackId: "tr1" }), {
          layers: [toastsLayer, QueryClient.layer],
        });

        yield* scene.expect(text("Aucun tag disponible. Crée-en un dans Tags.")).toBeVisible;
        yield* scene.expect(role("combobox", { name: "Ajouter un tag" })).toBeDisabled;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tag editor renders each tag once without duplicates and labels inherited tags", async () => {
  vi.spyOn(api.tags, "forTrack").mockResolvedValue(
    assertions([
      { tag: tag("t1", "Chill"), value: null, source: "manual", inherited: false, via: null },
      { tag: tag("t1", "Chill"), value: null, source: "auto", inherited: false, via: null },
      {
        tag: tag("t2", "Nocturne"),
        value: null,
        source: "manual",
        inherited: true,
        via: { type: "album", id: "al1" },
      },
    ]),
  );
  vi.spyOn(api.tags, "list").mockResolvedValue(
    tagList([tag("t1", "Chill"), tag("t2", "Nocturne"), tag("t3", "Fête")]),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagEditor({ trackId: "tr1" }), {
          layers: [toastsLayer, QueryClient.layer],
        });

        yield* scene.expect(role("button", { name: "Retirer Chill" })).toBeVisible;
        yield* scene.expect(text(/hérité de l'album/)).toBeVisible;
        yield* scene.expect(role("combobox", { name: "Ajouter un tag" })).toBeVisible;
        expect(scene.root.querySelectorAll("span.chip").length).toBe(1);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tag editor filters tags accent-insensitively and adds first match on submit", async () => {
  let currentItems: Array<{
    readonly tag: ReturnType<typeof tag>;
    readonly value: null;
    readonly source: "manual";
    readonly inherited: false;
    readonly via: null;
  }> = [];
  vi.spyOn(api.tags, "forTrack").mockImplementation(async () => assertions(currentItems));
  vi.spyOn(api.tags, "list").mockResolvedValue(
    tagList([tag("t1", "Chill"), tag("t2", "Électro"), tag("t3", "Synthwave")]),
  );
  const replaceSpy = vi.spyOn(api.tags, "replaceForTrack").mockImplementation(async () => {
    currentItems = [
      { tag: tag("t2", "Électro"), value: null, source: "manual", inherited: false, via: null },
    ];
    return assertions(currentItems);
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagEditor({ trackId: "tr1" }), {
          layers: [toastsLayer, QueryClient.layer],
        });

        const combobox = role("combobox", { name: "Ajouter un tag" });
        yield* scene.type(combobox, "electro");
        yield* scene.press("Enter", combobox);

        expect(replaceSpy).toHaveBeenCalledWith("tr1", [{ tagId: "t2", value: null }]);
        yield* scene.expect(role("button", { name: "Retirer Électro" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
