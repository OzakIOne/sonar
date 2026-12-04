import { Command, Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { isCollectionOffline } from "./collection-commands.ts";
import { Track } from "./schemas.ts";
import { CollectionActions } from "./track-list.ts";

const t = createTranslator("fr");

type CollectionActionsMsg = Component.Message<typeof CollectionActions>;

const track: typeof Track.Type = {
  id: "t1",
  title: "Nuit Blanche",
  albumId: "a1",
  albumTitle: "NB",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  trackNo: 1,
  discNo: null,
  durationMs: 183000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/x",
  format: "flac",
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  version: null,
  tags: [],
};

const StartCollectionRadioCommand = Command.make(
  "trackList/StartCollectionRadio",
  { args: { tracks: Schema.Array(Track) } },
  (): Effect.Effect<CollectionActionsMsg> =>
    Effect.succeed({ _tag: "CompletedAction", message: "", tone: "success" }),
);

test("CollectionActions: the radio item starts a collection radio and toasts its outcome", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(CollectionActions, { tracks: [track] });
        const started = t("track.toast.collectionRadio.other", { count: "3" });

        s.send({ _tag: "RequestedOpenMenu" })
          .send({ _tag: "PickedMenuItem", value: "radio" })
          .expectExact(StartCollectionRadioCommand.make({ tracks: [track] }))
          .resolve(StartCollectionRadioCommand, {
            _tag: "CompletedAction",
            message: started,
            tone: "success",
          })
          .expectExact(ShowToast.make({ message: started, tone: "success" }))
          .resolve(ShowToast, Component.noop)
          .expectNone();
      }),
    ),
  );
});

const ToggleCollectionOfflineCommand = Command.make(
  "trackList/ToggleCollectionOffline",
  { args: { tracks: Schema.Array(Track), remove: Schema.Boolean } },
  (): Effect.Effect<CollectionActionsMsg> =>
    Effect.succeed({ _tag: "CompletedAction", message: "", tone: "success" }),
);

test("CollectionActions: keeps a collection offline, then offers to remove it once complete", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(CollectionActions, { tracks: [track], offline: true });
        const kept = t("track.toast.collectionOffline.one", { count: "1" });

        s.send({ _tag: "PickedMenuItem", value: "offline" })
          .expectExact(ToggleCollectionOfflineCommand.make({ tracks: [track], remove: false }))
          .resolve(ToggleCollectionOfflineCommand, {
            _tag: "CompletedAction",
            message: kept,
            tone: "success",
          })
          .expectExact(ShowToast.make({ message: kept, tone: "success" }))
          .resolve(ShowToast, Component.noop)
          .send({ _tag: "ChangedOffline", trackIds: [track.id] })
          .send({ _tag: "PickedMenuItem", value: "offline" })
          .expectExact(ToggleCollectionOfflineCommand.make({ tracks: [track], remove: true }))
          .resolve(ToggleCollectionOfflineCommand, {
            _tag: "CompletedAction",
            message: kept,
            tone: "neutral",
          })
          .expectExact(ShowToast.make({ message: kept, tone: "neutral" }))
          .resolve(ShowToast, Component.noop)
          .expectNone();
      }),
    ),
  );
});

test("a collection counts as offline only when every track is kept", () => {
  expect(isCollectionOffline({ trackIds: ["a", "b"], offlineIds: ["a", "b", "c"] })).toBe(true);
  expect(isCollectionOffline({ trackIds: ["a", "b"], offlineIds: ["a"] })).toBe(false);
  expect(isCollectionOffline({ trackIds: [], offlineIds: ["a"] })).toBe(false);
});
