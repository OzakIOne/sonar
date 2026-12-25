// @vitest-environment happy-dom
import { SonarApiError, type Tag } from "@sonar/api-client";
import { Effect, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { focusPlaylist } from "../lib/inspector.ts";
import { toastsLayer } from "../lib/toast.ts";
import { RuleEditor, toggleCriterion } from "./rule-editor.ts";
import { ToastRegion } from "./toast-region.ts";

afterEach(() => {
  vi.restoreAllMocks();
  focusPlaylist(null);
});

const run = <E>(effect: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestClock.layer())));

const playlist = {
  id: "p1",
  ownerId: "o1",
  name: "Auto",
  description: null,
  mode: "auto" as const,
  rule: "sort:title",
  frozen: false,
  coverId: null,
  itemCount: 0,
  durationMs: 0,
  createdAt: "",
  updatedAt: "",
  sortHint: "manual",
  folderId: null,
};

const track = {
  id: "t1",
  title: "Nuit Blanche",
  albumId: "a1",
  albumTitle: "NB",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  trackNo: 1,
  discNo: null,
  durationMs: 180_000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/x",
  format: "flac" as const,
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: [],
};

const pinned = {
  trackId: "t1",
  position: 1,
  origin: "pin" as const,
  addedAt: "",
  addedBy: null,
  track,
};

const emptyTags: { items: Array<Tag>; total: number; limit: number; offset: number } = {
  items: [],
  total: 0,
  limit: 200,
  offset: 0,
};

const stubBaseApis = (options?: {
  readonly items?: ReadonlyArray<typeof pinned>;
  readonly tags?: typeof emptyTags;
}) => {
  vi.spyOn(api.playlists, "items").mockResolvedValue({
    items: [...(options?.items ?? [])],
    total: options?.items?.length ?? 0,
    limit: 200,
    offset: 0,
  });
  vi.spyOn(api.tags, "list").mockResolvedValue(options?.tags ?? emptyTags);
  vi.spyOn(api.views, "run").mockResolvedValue({
    query: "sort:title",
    sort: "title",
    items: [],
    total: 0,
    limit: 500,
    offset: 0,
  });
};

test("toggleCriterion sets empty draft, appends/toggles criteria, and replaces sort", () => {
  expect(toggleCriterion("", "genre:rap-fr")).toBe("genre:rap-fr");
  expect(toggleCriterion("genre:rap-fr", "energie>=4")).toBe("genre:rap-fr energie>=4");
  expect(toggleCriterion("genre:rap-fr energie>=4", "sort:-playCount")).toBe(
    "genre:rap-fr energie>=4 sort:-playCount",
  );
  expect(toggleCriterion("genre:rap-fr energie>=4 sort:-playCount", "energie>=4")).toBe(
    "genre:rap-fr sort:-playCount",
  );
  expect(toggleCriterion("genre:rap-fr sort:title", "sort:-playCount")).toBe(
    "genre:rap-fr sort:-playCount",
  );
});

test("save sends modified rule and emits a success toast", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis({
        tags: {
          items: [
            {
              id: "tg1",
              facet: "genre",
              slug: "rap-fr",
              name: "Rap FR",
              valueType: "enum",
              color: null,
              hidden: false,
              parents: [],
              aliases: [],
              createdAt: "",
            },
          ],
          total: 1,
          limit: 200,
          offset: 0,
        },
      });
      const updateSpy = vi
        .spyOn(api.playlists, "update")
        .mockResolvedValue({ ...playlist, rule: "genre:rap-fr" });
      focusPlaylist(playlist);

      const scene = yield* Scene.make(h.div(RuleEditor({ playlistId: "p1" }), ToastRegion()), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.type(role("textbox", { name: "Règle" }), "genre:rap-fr");
      yield* scene.click(role("button", { name: "Enregistrer" }));
      expect(updateSpy).toHaveBeenCalledWith("p1", { mode: "auto", rule: "genre:rap-fr" });
      yield* scene.expect(text("Règle enregistrée")).toBeVisible;
    }),
  ));

test("switching an auto playlist to manual saves a null rule", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis();
      const updateSpy = vi
        .spyOn(api.playlists, "update")
        .mockResolvedValue({ ...playlist, mode: "manual", rule: null });
      focusPlaylist(playlist);

      const scene = yield* Scene.make(h.div(RuleEditor({ playlistId: "p1" }), ToastRegion()), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.click(role("button", { name: "Manuelle" }));
      yield* scene.click(role("button", { name: "Enregistrer" }));
      expect(updateSpy).toHaveBeenCalledWith("p1", { mode: "manual", rule: null });
      yield* scene.expect(text("Playlist passée en manuelle")).toBeVisible;
    }),
  ));

test("draft rule preview displays count and duration, and renders invalid_query position inline", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        items: [],
        total: 0,
        limit: 200,
        offset: 0,
      });
      vi.spyOn(api.tags, "list").mockResolvedValue(emptyTags);
      vi.spyOn(api.views, "run").mockImplementation(({ query }) => {
        if (query === "genre:((") {
          return Promise.reject(
            new SonarApiError({
              status: 422,
              code: "invalid_query",
              detail: "Prédicat invalide (position 6)",
              problem: { code: "invalid_query", position: 6 },
            }),
          );
        }
        return Promise.resolve({
          query,
          sort: "-addedAt",
          items: [track, { ...track, id: "t2", durationMs: 240_000 }],
          total: 2,
          limit: 500,
          offset: 0,
        });
      });
      focusPlaylist(playlist);

      const scene = yield* Scene.make(RuleEditor({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.type(role("textbox", { name: "Règle" }), "genre:chill");
      yield* scene.expect(text("La règle trouve 2 pistes · 7 min")).toBeVisible;

      yield* scene.type(role("textbox", { name: "Règle" }), "genre:((");
      yield* scene.expect(text("Requête invalide au caractère 7.")).toBeVisible;
    }),
  ));

test("manual playlist offers conversion CTA to automatic mode", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis();
      focusPlaylist({ ...playlist, mode: "manual", rule: null });

      const scene = yield* Scene.make(RuleEditor({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(role("button", { name: "Passer en automatique" })).toBeVisible;
      yield* scene.click(role("button", { name: "Passer en automatique" }));
      yield* scene.expect(role("textbox", { name: "Règle" })).toBeVisible;
    }),
  ));

test("SaveRule preserves SonarApiError invalid_query with position and displays syntax error", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis();
      vi.spyOn(api.playlists, "update").mockRejectedValueOnce(
        new SonarApiError({
          status: 422,
          code: "invalid_query",
          detail: "Prédicat invalide (position 6)",
          problem: { code: "invalid_query", position: 6 },
        }),
      );
      focusPlaylist(playlist);

      const scene = yield* Scene.make(RuleEditor({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.type(role("textbox", { name: "Règle" }), "genre:((");
      yield* scene.click(role("button", { name: "Enregistrer" }));
      yield* scene.expect(text("Requête invalide au caractère 7.")).toBeVisible;
    }),
  ));

test("discarding draft resets back to saved values while preserving pinned items", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis({ items: [pinned] });
      focusPlaylist(playlist);

      const scene = yield* Scene.make(RuleEditor({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(text("Nuit Blanche")).toBeVisible;
      yield* scene.type(role("textbox", { name: "Règle" }), "genre:rap-fr");
      yield* scene.click(role("button", { name: "Annuler" }));
      yield* scene.expect(role("textbox", { name: "Règle" })).toHaveValue("sort:title");
      yield* scene.expect(text("Nuit Blanche")).toBeVisible;
    }),
  ));

test("mismatched playlistId prop ignores stale inspector playlist", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis();
      focusPlaylist(playlist);

      const scene = yield* Scene.make(RuleEditor({ playlistId: "p2" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(role("textbox", { name: "Règle" })).toBeAbsent;
    }),
  ));

test("preview omits partial duration when loaded items are fewer than total", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.playlists, "items").mockResolvedValue({
        items: [],
        total: 0,
        limit: 200,
        offset: 0,
      });
      vi.spyOn(api.tags, "list").mockResolvedValue(emptyTags);
      vi.spyOn(api.views, "run").mockResolvedValue({
        query: "sort:title",
        sort: "title",
        items: [track],
        total: 600,
        limit: 500,
        offset: 0,
      });
      focusPlaylist(playlist);

      const scene = yield* Scene.make(RuleEditor({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(text("La règle trouve 600 pistes")).toBeVisible;
    }),
  ));

test("autocomplete suggests available tags by facet and applies clicked suggestion", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis({
        tags: {
          items: [
            {
              id: "tg1",
              facet: "genre",
              slug: "r-b",
              name: "R&B",
              valueType: "enum",
              color: null,
              hidden: false,
              parents: [],
              aliases: ["rnb"],
              createdAt: "",
            },
          ],
          total: 1,
          limit: 200,
          offset: 0,
        },
      });
      focusPlaylist({ ...playlist, rule: "genre:" });

      const scene = yield* Scene.make(RuleEditor({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(role("listbox", { name: "Suggestions de règle" })).toBeVisible;
      yield* scene.click(role("option", { name: /R&B/ }));
      yield* scene.expect(role("textbox", { name: "Règle" })).toHaveValue("genre:r-b ");
    }),
  ));

test("saving a rule with a missing genre tag prompts auto-creation via toast and inline button", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis();
      vi.spyOn(api.playlists, "update").mockResolvedValue({
        ...playlist,
        rule: "genre:synth-wave",
      });
      const createTagSpy = vi.spyOn(api.tags, "create").mockResolvedValue({
        id: "tg-new",
        facet: "genre",
        slug: "synth-wave",
        name: "Synth Wave",
        valueType: "enum",
        color: null,
        hidden: false,
        parents: [],
        aliases: [],
        createdAt: "",
      });
      focusPlaylist(playlist);

      const scene = yield* Scene.make(h.div(RuleEditor({ playlistId: "p1" }), ToastRegion()), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.type(role("textbox", { name: "Règle" }), "genre:synth-wave");
      yield* scene.click(role("button", { name: "Enregistrer" }));
      yield* scene.expect(text("Règle enregistrée · le tag « Synth Wave » n'existe pas encore"))
        .toBeVisible;

      yield* scene.click(
        role("button", { name: /Créer/ }).in(role("region", { name: "Notifications" })),
      );
      expect(createTagSpy).toHaveBeenCalled();
    }),
  ));

test("typing in the rule keeps the same focused field", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis();
      focusPlaylist(playlist);

      const scene = yield* Scene.make(RuleEditor({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });
      const fieldBefore = scene.root.querySelector("#rule-editor-rule");

      yield* scene.type(role("textbox", { name: "Règle" }), "genre:rap");

      expect(scene.root.querySelector("#rule-editor-rule")).toBe(fieldBefore);
      yield* scene.expect(role("textbox", { name: "Règle" })).toBeFocused;
      yield* scene.expect(role("textbox", { name: "Règle" })).toHaveValue("genre:rap");
    }),
  ));

test("the selected playlist mode carries a pressed style the other modes lack", () =>
  run(
    Effect.gen(function* () {
      stubBaseApis();
      focusPlaylist(playlist);

      const scene = yield* Scene.make(RuleEditor({ playlistId: "p1" }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene
        .expect(role("button", { name: "Automatique" }))
        .toHaveAttribute("aria-pressed", "true");
      const pressedClasses = css
        .class({ _pressed: { backgroundColor: "accentSoft", color: "fg" } })
        .split(" ");
      const selected = scene.root.querySelector('.segmented-option[aria-pressed="true"]');
      expect([...(selected?.classList ?? [])]).toEqual(expect.arrayContaining(pressedClasses));
    }),
  ));
