import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ListPinned, RuleEditor, RuleEditorMessage, SaveRule } from "./rule-editor.ts";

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

const pinned = {
  trackId: "t1",
  position: 1,
  origin: "pin" as const,
  addedAt: "",
  addedBy: null,
  track: {
    id: "t1",
    title: "Nuit Blanche",
    albumId: "a1",
    albumTitle: "NB",
    coverId: null,
    artists: [{ id: "ar1", name: "QB9" }],
    trackNo: 1,
    discNo: null,
    durationMs: 1000,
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
    playCount: 0,
    lastPlayedAt: null,
    tags: [],
  },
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
        expect(s.model.pinned).toHaveLength(1);
        s.send(RuleEditorMessage.UpdatedRule({ rule: "sort:-playCount" }));
        expect(s.model.rule).toBe("sort:-playCount");
      }),
    ),
  );
});

test("save sends manual-null rule only for non-manual modes and focuses the result", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        s.send(RuleEditorMessage.ClickedSave()).expectExact(SaveRule);
        expect(s.pending[0]?.command.args).toEqual({
          playlistId: "p1",
          mode: "auto",
          rule: "sort:title",
        });
        s.resolve(
          SaveRule,
          RuleEditorMessage.SucceededSaveRule({
            playlist: { ...playlist, rule: "genre:rap-fr" },
          }),
        );
        expect(s.model.message).toBe("Règle enregistrée.");
        expect(s.model.rule).toBe("genre:rap-fr");
      }),
    ),
  );
});

test("manual mode saves a null rule", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(
          RuleEditorMessage.FocusedPlaylist({
            playlist: { ...playlist, mode: "manual", rule: null },
          }),
        );
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        expect(s.model.mode).toBe("manual");
        expect(s.model.rule).toBe("");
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
      }),
    ),
  );
});

test("a refocus of the same playlist reloads pins without discarding the draft", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        s.send(RuleEditorMessage.UpdatedRule({ rule: "sort:-playCount" }));
        s.send(RuleEditorMessage.UpdatedMode({ mode: "hybrid" }));
        expect(s.model.rule).toBe("sort:-playCount");
        // The detail page republishes the same playlist after a pin.
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        expect(s.model.rule).toBe("sort:-playCount");
        expect(s.model.mode).toBe("hybrid");
        s.expectExact(ListPinned);
        expect(s.pending[0]?.command.args).toEqual({ playlistId: "p1" });
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [pinned] }));
        expect(s.model.pinned).toHaveLength(1);
        expect(s.model.rule).toBe("sort:-playCount");
      }),
    ),
  );
});

test("focusing a different playlist resets the draft to that playlist", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(RuleEditor, {});
        s.send(RuleEditorMessage.FocusedPlaylist({ playlist }));
        s.resolve(ListPinned, RuleEditorMessage.SucceededListPinned({ pinned: [] }));
        s.send(RuleEditorMessage.UpdatedRule({ rule: "draft" }));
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
