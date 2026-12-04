import { createTranslator } from "@sonar/i18n";
import { Effect, Random } from "effect";
import { api } from "../lib/client.ts";
import type { PlayableTrack } from "../lib/compact-track.ts";
import { plural } from "../lib/format.ts";
import { playQueue } from "../lib/player.ts";
import {
  RADIO_COLLECTION_PICKS,
  RADIO_SEEDS,
  RADIO_SIMILAR_LIMIT,
  radioQueue,
} from "../lib/radio.ts";
import type { ToastTone } from "../lib/toast.ts";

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
