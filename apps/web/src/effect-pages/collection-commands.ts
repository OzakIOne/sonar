import { createTranslator } from "@sonar/i18n";
import { Effect, Random } from "effect";
import { api } from "../lib/client.ts";
import { compactTrack, type PlayableTrack } from "../lib/compact-track.ts";
import { plural } from "../lib/format.ts";
import { offline, OfflineLockedError } from "../lib/offline.ts";
import { playQueue } from "../lib/player.ts";
import {
  RADIO_COLLECTION_PICKS,
  RADIO_SEEDS,
  RADIO_SIMILAR_LIMIT,
  radioQueue,
} from "../lib/radio.ts";
import type { ToastTone } from "../lib/toast.ts";
import { toggleOffline } from "./download-button.ts";

const t = createTranslator("fr");

export interface CollectionOutcome {
  readonly message: string;
  readonly tone: ToastTone;
}

const similarTo = (seed: PlayableTrack) =>
  Effect.tryPromise(() => api.library.similarTracks(seed.id, { limit: RADIO_SIMILAR_LIMIT })).pipe(
    Effect.map((list): ReadonlyArray<PlayableTrack> => list.items),
    Effect.orElseSucceed((): ReadonlyArray<PlayableTrack> => []),
  );

export const startCollectionRadio = Effect.fn("CollectionRadio.start")(function* (
  tracks: ReadonlyArray<PlayableTrack>,
) {
  if (tracks.length === 0) {
    const failed: CollectionOutcome = { message: t("track.toast.radioFailed"), tone: "danger" };
    return failed;
  }
  const shuffled = yield* Random.shuffle(tracks);
  const picks = shuffled.slice(0, RADIO_COLLECTION_PICKS);
  const similar = yield* Effect.forEach(picks.slice(0, RADIO_SEEDS), similarTo, {
    concurrency: RADIO_SEEDS,
  });
  const queue = radioQueue({ picks, similar });
  if (queue.length === picks.length) {
    playQueue(shuffled, 0);
    const empty: CollectionOutcome = {
      message: t("track.toast.collectionRadioEmpty"),
      tone: "neutral",
    };
    return empty;
  }
  playQueue(queue, 0);
  const started: CollectionOutcome = {
    message: plural({
      count: queue.length,
      one: "track.toast.collectionRadio.one",
      other: "track.toast.collectionRadio.other",
    }),
    tone: "success",
  };
  return started;
});

type DownloadOutcome = "saved" | "failed" | "locked";

const downloadOne = (track: PlayableTrack) =>
  toggleOffline({ track: compactTrack(track), remove: false }).pipe(
    Effect.match({
      onSuccess: (): DownloadOutcome => "saved",
      onFailure: (error): DownloadOutcome =>
        error instanceof OfflineLockedError ? "locked" : "failed",
    }),
  );

export const isCollectionOffline = (options: {
  readonly trackIds: ReadonlyArray<string>;
  readonly offlineIds: ReadonlyArray<string>;
}): boolean =>
  options.trackIds.length > 0 && options.trackIds.every((id) => options.offlineIds.includes(id));

const keepCollectionOffline = Effect.fn("CollectionOffline.keep")(function* (
  tracks: ReadonlyArray<PlayableTrack>,
) {
  let saved = 0;
  let failed = 0;
  for (const track of tracks.filter((candidate) => !offline.isDownloaded(candidate.id))) {
    const outcome = yield* downloadOne(track);
    if (outcome === "locked") {
      const locked: CollectionOutcome = { message: t("track.toast.offlineFailed"), tone: "danger" };
      return locked;
    }
    if (outcome === "saved") saved += 1;
    else failed += 1;
  }
  if (failed > 0) {
    const partial: CollectionOutcome = {
      message: t("track.toast.collectionOfflinePartial", {
        count: String(saved),
        failed: String(failed),
      }),
      tone: "danger",
    };
    return partial;
  }
  const kept: CollectionOutcome = {
    message: plural({
      count: tracks.length,
      one: "track.toast.collectionOffline.one",
      other: "track.toast.collectionOffline.other",
    }),
    tone: "success",
  };
  return kept;
});

const removeCollectionOffline = Effect.fn("CollectionOffline.remove")(function* (
  tracks: ReadonlyArray<PlayableTrack>,
) {
  const removed = yield* Effect.forEach(
    tracks.filter((track) => offline.isDownloaded(track.id)),
    (track) => toggleOffline({ track: compactTrack(track), remove: true }),
    { concurrency: 1 },
  ).pipe(Effect.match({ onSuccess: (done) => done.length, onFailure: () => null }));
  if (removed === null) {
    const failed: CollectionOutcome = { message: t("track.toast.offlineFailed"), tone: "danger" };
    return failed;
  }
  const done: CollectionOutcome = {
    message: plural({
      count: removed,
      one: "track.toast.collectionOfflineRemoved.one",
      other: "track.toast.collectionOfflineRemoved.other",
    }),
    tone: "neutral",
  };
  return done;
});

export const toggleCollectionOffline = (options: {
  readonly tracks: ReadonlyArray<PlayableTrack>;
  readonly remove: boolean;
}) =>
  options.remove ? removeCollectionOffline(options.tracks) : keepCollectionOffline(options.tracks);
