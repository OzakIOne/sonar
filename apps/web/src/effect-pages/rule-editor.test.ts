import { Component, Query, Router } from "@effect/ui";
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer } from "effect";
import { expect, test, vi } from "vitest";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { FocusPlaylist, focusPlaylist } from "../lib/inspector.ts";
import { ShowToast, toastsLayer } from "../lib/toast.ts";
import {
  CreateMissingTag,
  ListPinned,
  PromptCreateMissingTag,
  RuleEditor,
  RuleEditorMessage,
  SaveRule,
} from "./rule-editor.ts";
import { QueryFailure } from "./run-query.ts";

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

test("focused playlist seeds mode, rule and reloads pins", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        expect(s.model.mode).toBe("auto");
        expect(s.model.rule).toBe("sort:title");
        s.expectExact(ListPinned);
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [pinned] }));
        s.keepPending("preview");
        s.keepPending("tags");
        expect(s.model.pinned).toHaveLength(1);
        s.send(RuleEditorMessage.UpdatedRule({ rule: "sort:-playCount" }));
        s.keepPending("preview");
        expect(s.model.rule).toBe("sort:-playCount");
      }),
    ),
  );
});

test("save sends modified rule and emits a success toast", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        s.keepPending("preview");
        s.keepPending("tags");
        s.send(RuleEditorMessage.UpdatedRule({ rule: "genre:rap-fr" }));
        s.keepPending("preview");
        s.send(RuleEditorMessage.ClickedSave()).expectExact(SaveRule);
        expect(s.pending[0]?.command.args).toEqual({
          playlistId: "p1",
          mode: "auto",
          rule: "genre:rap-fr",
        });
        s.resolve(
          SaveRule,
          RuleEditorMessage.SucceededSaveRule({
            playlist: { ...playlist, rule: "genre:rap-fr" },
          }),
        );
        s.expectExact(FocusPlaylist, ShowToast);
        expect(s.pending[1]?.command.args).toEqual({
          message: "Règle enregistrée",
          tone: "success",
        });
        s.resolve(FocusPlaylist, Component.noop);
        s.resolve(ShowToast, Component.noop);
        expect(s.model.rule).toBe("genre:rap-fr");
      }),
    ),
  );
  focusPlaylist(null);
});

test("switching an auto playlist to manual saves a null rule", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        s.keepPending("preview");
        s.keepPending("tags");
        s.send(RuleEditorMessage.UpdatedMode({ mode: "manual" }));
        s.send(RuleEditorMessage.ClickedSave()).expectExact(SaveRule);
        expect(s.pending[0]?.command.args).toEqual({
          playlistId: "p1",
          mode: "manual",
          rule: null,
        });
        s.resolve(
          SaveRule,
          RuleEditorMessage.SucceededSaveRule({
            playlist: { ...playlist, mode: "manual", rule: null },
          }),
        );
        s.expectExact(FocusPlaylist, ShowToast);
        expect(s.pending[1]?.command.args).toEqual({
          message: "Playlist passée en manuelle",
          tone: "success",
        });
        s.resolve(FocusPlaylist, Component.noop);
        s.resolve(ShowToast, Component.noop);
      }),
    ),
  );
  focusPlaylist(null);
});

test("a refocus of the same playlist reloads pins without discarding the draft", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        s.keepPending("preview");
        s.keepPending("tags");
        s.send(RuleEditorMessage.UpdatedRule({ rule: "sort:-playCount" }));
        s.keepPending("preview");
        s.send(RuleEditorMessage.UpdatedMode({ mode: "hybrid" }));
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        expect(s.model.rule).toBe("sort:-playCount");
        expect(s.model.mode).toBe("hybrid");
        s.expectExact(ListPinned);
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [pinned] }));
        expect(s.model.pinned).toHaveLength(1);
        expect(s.model.rule).toBe("sort:-playCount");
      }),
    ),
  );
});

test("focusing a different playlist or discarding draft resets back to saved values", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        s.keepPending("preview");
        s.keepPending("tags");
        s.send(RuleEditorMessage.UpdatedRule({ rule: "draft" }));
        s.keepPending("preview");
        s.send(RuleEditorMessage.DiscardedDraft());
        s.keepPending("preview");
        expect(s.model.rule).toBe("sort:title");

        s.send(RuleEditorMessage.UpdatedRule({ rule: "draft-2" }));
        s.keepPending("preview");
        s.send(
          RuleEditorMessage.FocusedPlaylist({
            playlist: { ...playlist, id: "p2", rule: "genre:pop", mode: "manual" },
          }),
        );
        expect(s.model.rule).toBe("genre:pop");
        expect(s.model.mode).toBe("manual");
        expect(s.model.pinned).toEqual([]);
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
      }),
    ),
  );
});

test("scene: draft rule preview displays count and duration, and renders invalid_query position inline", async () => {
  focusPlaylist(playlist);
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(RuleEditor, {});
          s.keepPending("preview")
            .keepPending("tags")
            .type(HtmlLocator.role("textbox", { name: "Règle" }), "genre:chill")
            .loaded("preview", {
              query: "genre:chill",
              sort: "-addedAt",
              items: [track, { ...track, id: "t2", durationMs: 240_000 }],
              total: 2,
              limit: 500,
              offset: 0,
            })
            .expect(Locator.text("La règle trouve 2 pistes · 7 min"))
            .toHaveText("La règle trouve 2 pistes · 7 min")
            .type(HtmlLocator.role("textbox", { name: "Règle" }), "genre:((")
            .loadFailed(
              "preview",
              new QueryFailure({
                code: "invalid_query",
                detail: "Prédicat invalide (position 6)",
                status: 422,
                position: 6,
              }),
            )
            .expect(Locator.text("Requête invalide au caractère 7."))
            .toHaveText("Requête invalide au caractère 7.");
        }),
      ),
    );
  } finally {
    focusPlaylist(null);
  }
});

test("scene: manual playlist offers conversion CTA to automatic mode", async () => {
  focusPlaylist({ ...playlist, mode: "manual", rule: null });
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(RuleEditor, {});
          s.expect(HtmlLocator.role("button", { name: "Passer en automatique" }))
            .toExist()
            .click(HtmlLocator.role("button", { name: "Passer en automatique" }))
            .keepPending("tags")
            .expect(HtmlLocator.role("textbox", { name: "Règle" }))
            .toExist();
        }),
      ),
    );
  } finally {
    focusPlaylist(null);
  }
});

test("SaveRule.layer preserves SonarApiError invalid_query with position and displays syntax error", async () => {
  const updateSpy = vi.spyOn(api.playlists, "update").mockRejectedValueOnce(
    new SonarApiError({
      status: 422,
      code: "invalid_query",
      detail: "Prédicat invalide (position 6)",
      problem: { code: "invalid_query", position: 6 },
    }),
  );
  const runSpy = vi.spyOn(api.views, "run").mockResolvedValue({
    query: "genre:((",
    sort: "title",
    items: [],
    total: 0,
    limit: 500,
    offset: 0,
  });
  focusPlaylist(playlist);
  const provided = Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: "/playlists/p1" }),
    Query.layer(),
    toastsLayer,
    TestHost.layer(),
  );
  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(RuleEditor, { playlistId: "p1" });
        yield* play.type(HtmlLocator.role("textbox", { name: "Règle" }), "genre:((");
        yield* play.click(HtmlLocator.role("button", { name: "Enregistrer" }));
        yield* TestHost.settle;
        yield* play.expect(Locator.text("Requête invalide au caractère 7.")).toExist();
      }).pipe(Effect.scoped, Effect.provide(provided)),
    );
  } finally {
    focusPlaylist(null);
    updateSpy.mockRestore();
    runSpy.mockRestore();
  }
});

test("ClickedDiscard and DiscardedDraft preserve pinned items", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [pinned] }));
        s.keepPending("preview");
        s.keepPending("tags");

        s.send(RuleEditorMessage.UpdatedRule({ rule: "genre:rap-fr" }));
        s.keepPending("preview");
        s.send(RuleEditorMessage.ClickedDiscard());
        s.keepPending("preview");
        expect(s.model.rule).toBe("sort:title");
        expect(s.model.pinned).toEqual([pinned]);

        s.send(RuleEditorMessage.UpdatedRule({ rule: "energie>=4" }));
        s.keepPending("preview");
        s.send(RuleEditorMessage.DiscardedDraft());
        s.keepPending("preview");
        expect(s.model.rule).toBe("sort:title");
        expect(s.model.pinned).toEqual([pinned]);
      }),
    ),
  );
});

test("mismatched playlistId prop ignores stale inspector playlist on init and updates", async () => {
  focusPlaylist(playlist);
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(RuleEditor, { playlistId: "p2" });
          expect(s.model.playlist).toBeNull();
          s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
          expect(s.model.playlist).toBeNull();
          expect(s.pending).toHaveLength(0);

          const matching = { ...playlist, id: "p2", name: "Deuxième", rule: "genre:jazz" };
          s.send(RuleEditorMessage.FocusedPlaylist({ playlist: matching }));
          expect(s.model.playlist?.id).toBe("p2");
          expect(s.model.rule).toBe("genre:jazz");
          s.expectExact(ListPinned);
          s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
          s.keepPending("preview");
          s.keepPending("tags");
        }),
      ),
    );
  } finally {
    focusPlaylist(null);
  }
});

test("clicking example chips sets empty draft, appends/toggles criteria, and replaces sort", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist: { ...playlist, rule: "" } }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        s.keepPending("tags");

        s.send(RuleEditorMessage.ClickedExample({ example: "genre:rap-fr" }));
        s.keepPending("preview");
        expect(s.model.rule).toBe("genre:rap-fr");

        s.send(RuleEditorMessage.ClickedExample({ example: "energie>=4" }));
        s.keepPending("preview");
        expect(s.model.rule).toBe("genre:rap-fr energie>=4");

        s.send(RuleEditorMessage.ClickedExample({ example: "sort:-playCount" }));
        s.keepPending("preview");
        expect(s.model.rule).toBe("genre:rap-fr energie>=4 sort:-playCount");

        s.send(RuleEditorMessage.ClickedExample({ example: "energie>=4" }));
        s.keepPending("preview");
        expect(s.model.rule).toBe("genre:rap-fr sort:-playCount");

        s.send(RuleEditorMessage.UpdatedRule({ rule: "genre:rap-fr sort:title" }));
        s.keepPending("preview");
        s.send(RuleEditorMessage.ClickedExample({ example: "sort:-playCount" }));
        s.keepPending("preview");
        expect(s.model.rule).toBe("genre:rap-fr sort:-playCount");
      }),
    ),
  );
});

test("scene: preview omits partial duration when loaded items are fewer than total", async () => {
  focusPlaylist(playlist);
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(RuleEditor, {});
          s.keepPending("tags")
            .loaded("preview", {
              query: "sort:title",
              sort: "title",
              items: [track],
              total: 600,
              limit: 500,
              offset: 0,
            })
            .expect(Locator.text("La règle trouve 600 pistes"))
            .toHaveText("La règle trouve 600 pistes");
        }),
      ),
    );
  } finally {
    focusPlaylist(null);
  }
});

test("scene: autocomplete suggests available tags by facet and applies clicked suggestion", async () => {
  focusPlaylist({ ...playlist, rule: "genre:" });
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(RuleEditor, {});
          s.keepPending("preview")
            .loaded("tags", {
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
            })
            .expect(HtmlLocator.role("listbox", { name: "Suggestions de règle" }))
            .toExist()
            .click(HtmlLocator.role("option", { name: /R&B/ }))
            .keepPending("preview")
            .expect(HtmlLocator.role("textbox", { name: "Règle" }))
            .toHaveValue("genre:r-b ");
        }),
      ),
    );
  } finally {
    focusPlaylist(null);
  }
});

test("saving a rule with a missing genre tag prompts auto-creation via toast and inline button", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        s.keepPending("preview");
        s.loaded("tags", { items: [], total: 0, limit: 200, offset: 0 });

        s.send(RuleEditorMessage.UpdatedRule({ rule: "genre:synth-wave" }));
        s.keepPending("preview");
        s.send(RuleEditorMessage.ClickedSave()).expectExact(SaveRule);
        s.resolve(
          SaveRule,
          RuleEditorMessage.SucceededSaveRule({
            playlist: { ...playlist, rule: "genre:synth-wave" },
          }),
        );
        s.expectExact(FocusPlaylist, PromptCreateMissingTag);
        expect(s.pending[1]?.command.args).toEqual({
          facet: "genre",
          rawValue: "synth-wave",
          slug: "synth-wave",
        });
        s.resolve(FocusPlaylist, Component.noop);
        s.resolve(PromptCreateMissingTag, Component.noop);

        s.send(
          RuleEditorMessage.ClickedCreateMissingTag({
            facet: "genre",
            rawValue: "R&B",
            slug: "r-b",
          }),
        ).expectExact(CreateMissingTag);
        s.resolve(
          CreateMissingTag,
          RuleEditorMessage.SucceededCreateMissingTag({ name: "R&B", aliasCount: 4 }),
        );
        s.expectExact(ShowToast);
        s.resolve(ShowToast, Component.noop);
      }),
    ),
  );
  focusPlaylist(null);
});
