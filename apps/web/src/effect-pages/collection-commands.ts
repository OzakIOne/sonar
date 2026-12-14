import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Random } from "effect";
import { api } from "../lib/client.ts";
import { compactTrack, type PlayableTrack } from "../lib/compact-track.ts";
import { plural } from "../lib/format.ts";
import { offline, type OfflineError } from "../lib/offline.ts";
import { playQueue } from "../lib/player.ts";
import {
  RADIO_COLLECTION_PICKS,
  RADIO_SEEDS,
  RADIO_SIMILAR_LIMIT,
  radioQueue,
} from "../lib/radio.ts";
import type { ToastTone } from "../lib/toast.ts";
import { toggleOffline } from "./download-button.ts";
import { type ApiFailure, fetchFailure } from "./queries.ts";

const t = createTranslator("fr");

interface CollectionOutcome {
  readonly message: string;
  readonly tone: ToastTone;
}

type CollectionRadio =
  | { readonly kind: "failed" }
  | { readonly kind: "unrelated"; readonly queue: ReadonlyArray<PlayableTrack> }
  | { readonly kind: "started"; readonly queue: ReadonlyArray<PlayableTrack> };

export const buildCollectionRadio = Effect.fn("CollectionRadio.build")(function* (options: {
  readonly tracks: ReadonlyArray<PlayableTrack>;
  readonly similarTo: (
    seed: PlayableTrack,
  ) => Effect.Effect<ReadonlyArray<PlayableTrack>, ApiFailure>;
}) {
  const failed: CollectionRadio = { kind: "failed" };
  if (options.tracks.length === 0) return failed;
  const shuffled = yield* Random.shuffle(options.tracks);
  const picks = shuffled.slice(0, RADIO_COLLECTION_PICKS);
  const answers = yield* Effect.forEach(
    picks.slice(0, RADIO_SEEDS),
    (seed) => options.similarTo(seed).pipe(Effect.option),
    { concurrency: RADIO_SEEDS },
  );
  if (answers.every(Option.isNone)) return failed;
  const similar = answers.flatMap((answer) => (Option.isSome(answer) ? [answer.value] : []));
  const queue = radioQueue({ picks, similar });
  const radio: CollectionRadio =
    queue.length === picks.length
      ? { kind: "unrelated", queue: shuffled }
      : { kind: "started", queue };
  return radio;
});

const similarFromServer = (seed: PlayableTrack) =>
  fetchFailure(() => api.library.similarTracks(seed.id, { limit: RADIO_SIMILAR_LIMIT })).pipe(
    Effect.map((list): ReadonlyArray<PlayableTrack> => list.items),
  );

export const startCollectionRadio = Effect.fn("CollectionRadio.start")(function* (
  tracks: ReadonlyArray<PlayableTrack>,
) {
  const radio = yield* buildCollectionRadio({ tracks, similarTo: similarFromServer });
  if (radio.kind === "failed") {
    const failed: CollectionOutcome = { message: t("track.toast.radioFailed"), tone: "danger" };
    return failed;
  }
  playQueue({ tracks: radio.queue, start: 0 });
  if (radio.kind === "unrelated") {
    const unrelated: CollectionOutcome = {
      message: t("track.toast.collectionRadioEmpty"),
      tone: "neutral",
    };
    return unrelated;
  }
  const started: CollectionOutcome = {
    message: plural({
      count: radio.queue.length,
      one: "track.toast.collectionRadio.one",
      other: "track.toast.collectionRadio.other",
    }),
    tone: "success",
  };
  return started;
});

export const isCollectionOffline = (options: {
  readonly trackIds: ReadonlyArray<string>;
  readonly offlineIds: ReadonlyArray<string>;
}): boolean => {
  const kept = new Set(options.offlineIds);
  return options.trackIds.length > 0 && options.trackIds.every((id) => kept.has(id));
};

type DownloadOutcome = "saved" | "failed" | "locked";

interface DownloadSeries {
  readonly saved: number;
  readonly failed: number;
  readonly locked: boolean;
}

export const downloadSeries = Effect.fn("CollectionOffline.series")(function* (options: {
  readonly tracks: ReadonlyArray<PlayableTrack>;
  readonly isDownloaded: (trackId: string) => boolean;
  readonly download: (track: PlayableTrack) => Effect.Effect<void, OfflineError>;
}) {
  let saved = 0;
  let failed = 0;
  for (const track of options.tracks.filter((candidate) => !options.isDownloaded(candidate.id))) {
    const outcome = yield* options.download(track).pipe(
      Effect.as<DownloadOutcome>("saved"),
      Effect.catchTag("sonar/web/OfflineLockedError", () =>
        Effect.succeed<DownloadOutcome>("locked"),
      ),
      Effect.catchTag("sonar/web/OfflineDownloadError", () =>
        Effect.succeed<DownloadOutcome>("failed"),
      ),
    );
    if (outcome === "locked") {
      const locked: DownloadSeries = { saved, failed, locked: true };
      return locked;
    }
    if (outcome === "saved") saved += 1;
    else failed += 1;
  }
  const finished: DownloadSeries = { saved, failed, locked: false };
  return finished;
});

const keepCollectionOffline = Effect.fn("CollectionOffline.keep")(function* (
  tracks: ReadonlyArray<PlayableTrack>,
) {
  const series = yield* downloadSeries({
    tracks,
    isDownloaded: offline.isDownloaded,
    download: (track) => toggleOffline({ track: compactTrack(track), remove: false }),
  });
  if (series.locked) {
    const locked: CollectionOutcome = { message: t("track.toast.offlineFailed"), tone: "danger" };
    return locked;
  }
  if (series.failed > 0) {
    const partial: CollectionOutcome = {
      message: plural({
        count: series.failed,
        one: "track.toast.collectionOfflinePartial.one",
        other: "track.toast.collectionOfflinePartial.other",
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
