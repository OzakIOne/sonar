import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Track } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { api } from "../lib/client.ts";
import { isInteractiveTarget } from "../lib/keyboard.ts";
import {
  next,
  player,
  previous,
  setPlayingState,
  setPositionState,
  streamUrlFor,
} from "../lib/player.ts";

const t = createTranslator("fr");

const NowPlaying = Schema.NullOr(
  Schema.Struct({
    title: Schema.String,
    artists: Schema.String,
    durationMs: Schema.Number,
  }),
);

const PlayerBarMessage = UiSchema.TaggedEnum({
  ReadPlayer: {
    track: NowPlaying,
    playing: Schema.Boolean,
    position: Schema.Number,
  },

  PressedShortcut: { key: Schema.String },
  ClickedToggle: {},
});

type PlayerEvents = typeof PlayerBarMessage.Type;

const nowPlaying = (track: Track | null): typeof NowPlaying.Type =>
  track === null
    ? null
    : {
        title: track.title,
        artists: track.artists.map((artist) => artist.name).join(" · "),
        durationMs: track.durationMs,
      };

let audio: HTMLAudioElement | undefined;
let source: string | undefined;
let generation = 0;

const element = (): HTMLAudioElement => {
  if (audio === undefined) {
    const created = new Audio();
    created.preload = "metadata";
    created.addEventListener("play", () => setPlayingState(true));
    created.addEventListener("pause", () => setPlayingState(false));
    created.addEventListener("timeupdate", () => setPositionState(created.currentTime));
    created.addEventListener("ended", () => {
      if (!next()) created.pause();
      setPlayingState(!created.paused);
    });
    audio = created;
  }
  return audio;
};

const releaseSource = (): void => {
  if (source !== undefined && source.startsWith("blob:")) URL.revokeObjectURL(source);
  source = undefined;
};

const silence = (): void => {
  generation += 1;
  if (audio === undefined) return;
  const current = audio;
  current.pause();
  current.removeAttribute("src");
  current.load();
  releaseSource();
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
};

const metadata = (track: Track): MediaMetadata => {
  const artwork =
    track.coverId === null
      ? []
      : [{ src: api.urls.cover("album", track.coverId), sizes: "512x512" }];
  return new MediaMetadata({
    title: track.title,
    artist: track.artists.map((artist) => artist.name).join(" · "),
    album: track.albumTitle ?? "",
    artwork,
  });
};

const bindMediaSession = (): void => {
  if (!("mediaSession" in navigator)) return;
  const current = element();
  navigator.mediaSession.setActionHandler("play", () => {
    void current.play().catch(() => setPlayingState(false));
  });
  navigator.mediaSession.setActionHandler("pause", () => current.pause());
  navigator.mediaSession.setActionHandler("nexttrack", () => {
    if (!next()) current.pause();
  });
  navigator.mediaSession.setActionHandler("previoustrack", () => {
    previous();
  });
};

const load = (track: Track): void => {
  const current = element();
  generation += 1;
  const token = generation;
  current.pause();
  void streamUrlFor(track).then((url) => {
    if (token !== generation) {
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      return;
    }
    releaseSource();
    source = url;
    current.src = url;
    current.load();
    void current.play().catch(() => setPlayingState(false));
  });
  bindMediaSession();
  if ("mediaSession" in navigator) navigator.mediaSession.metadata = metadata(track);
};

const followTrack = (track: Track | null): void => {
  if (track === null) silence();
  else load(track);
};

const skipNext = (): void => {
  if (!next()) element().pause();
  setPlayingState(!element().paused);
};

const toggle = (): void => {
  const current = element();
  const wasPaused = current.paused;
  if (wasPaused) void current.play().catch(() => setPlayingState(false));
  else current.pause();
  setPlayingState(wasPaused);
};

const shortcutOf = (event: KeyboardEvent): string | undefined => {
  if (isInteractiveTarget(event.target)) return undefined;
  if (event.key === " ") return "space";
  if (event.key === "ArrowRight" && event.altKey) return "next";
  if (event.key === "ArrowLeft" && event.altKey) return "previous";
  return undefined;
};

const applyShortcut = (key: string): void => {
  if (key === "space") toggle();
  if (key === "next") skipNext();
  if (key === "previous") previous();
};

const togglePlayback = Command.make("TogglePlayback", {}, () =>
  Effect.sync(toggle).pipe(Effect.as(Component.noop)),
);

const runShortcut = Command.make("RunShortcut", { args: { key: Schema.String } }, ({ key }) =>
  Effect.sync(() => {
    applyShortcut(key);
    return Component.noop;
  }),
);

let syncedTrackId: string | null | undefined;

const syncTrack = (track: Track | null): void => {
  if ((track?.id ?? null) === syncedTrackId) return;
  syncedTrackId = track?.id ?? null;
  followTrack(track);
};

const playerFeed = (): Stream.Stream<PlayerEvents> =>
  player.changes().pipe(Stream.map(changeMessage));

const changeMessage = (state: {
  readonly queue: ReadonlyArray<Track>;
  readonly index: number;
  readonly playing: boolean;
  readonly position: number;
}): PlayerEvents => {
  const track = state.queue[state.index] ?? null;
  syncTrack(track);
  return PlayerBarMessage.ReadPlayer({
    track: nowPlaying(track),
    playing: state.playing,
    position: state.position,
  });
};

const shortcuts = Stream.fromEventListener<KeyboardEvent>(globalThis, "keydown").pipe(
  Stream.flatMap((event) => {
    const key = shortcutOf(event);
    if (key === undefined) return Stream.empty;
    event.preventDefault();
    return Stream.make(PlayerBarMessage.PressedShortcut({ key }));
  }),
);

export const PlayerBar = Html.component({
  name: "PlayerBar",
  model: Schema.Struct({
    track: NowPlaying,
    playing: Schema.Boolean,
    position: Schema.Number,
  }),
  message: PlayerBarMessage,
  restore: false,
}).make({
  init: () => ({
    track: nowPlaying(player.current()),
    playing: player.playing(),
    position: player.position(),
  }),
  update: ($, message) =>
    PlayerBarMessage.match(message, {
      ReadPlayer: ({ track, playing, position }) => ({
        track,
        playing,
        position,
      }),
      PressedShortcut: ({ key }) => $.run(runShortcut.make({ key })),
      ClickedToggle: () => $.run(togglePlayback.make()),
    }),
  subscriptions: () => [
    Subscription.make("player", playerFeed()),
    Subscription.make("shortcuts", shortcuts),
  ],
  view: (h, model) => {
    const track = model.track;
    if (track === null) return h.span.attr("hidden", "");
    return h.footer.class("player").children(
      h.button
        .attr("type", "button")
        .attr("aria-label", model.playing ? t("player.pause") : t("player.play"))
        .on("click", PlayerBarMessage.ClickedToggle())
        .children(model.playing ? "❚❚" : "▶"),
      h.div.class("title").children(h.span.children(track.title), h.small.children(track.artists)),
      h.span
        .class("mono", "muted")
        .children(`${Math.floor(model.position)}s / ${Math.round(track.durationMs / 1000)}s`),
    );
  },
});
