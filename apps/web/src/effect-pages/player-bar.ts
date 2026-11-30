import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import type { Track } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { api } from "../lib/client.ts";
import {
  cycleRepeat,
  next,
  player,
  previous,
  seekTo,
  setVolume,
  toggleMute,
  togglePlay,
  toggleShuffle,
  type PlayerState,
  type RepeatMode,
} from "../lib/player.ts";

const t = createTranslator("fr");

const Repeat = Schema.Literals(["off", "all", "one"]);

const VolumeStep = 0.05;

const NowPlaying = Schema.NullOr(
  Schema.Struct({
    trackId: Schema.String,
    title: Schema.String,
    artists: Schema.String,
    albumId: Schema.NullOr(Schema.String),
    albumTitle: Schema.NullOr(Schema.String),
    coverId: Schema.NullOr(Schema.String),
    durationMs: Schema.Number,
  }),
);

const PlayerBarMessage = UiSchema.TaggedEnum({
  ReadPlayer: {
    track: NowPlaying,
    playing: Schema.Boolean,
    position: Schema.Number,
    volume: Schema.Number,
    muted: Schema.Boolean,
    shuffle: Schema.Boolean,
    repeat: Repeat,
  },
  ClickedToggle: {},
  ClickedNext: {},
  ClickedPrevious: {},
  ClickedShuffle: {},
  ClickedRepeat: {},
  ClickedMute: {},
  Sought: { seconds: Schema.Number },
  ChangedVolume: { volume: Schema.Number },
  PressedShortcut: { key: Schema.String },
});

type PlayerEvents = typeof PlayerBarMessage.Type;

const nowPlaying = (track: Track | null): typeof NowPlaying.Type =>
  track === null
    ? null
    : {
        trackId: track.id,
        title: track.title,
        artists: track.artists.map((artist) => artist.name).join(" · "),
        albumId: track.albumId ?? null,
        albumTitle: track.albumTitle ?? null,
        coverId: track.coverId,
        durationMs: track.durationMs,
      };

const clock = (seconds: number): string => {
  const total = Math.max(0, Math.floor(seconds));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const restartOrPrevious = (): void => {
  if (player.position() > 3) seekTo(0);
  else if (!previous()) seekTo(0);
};

const icon = <Msg>(h: Html.H<Msg>, paths: ReadonlyArray<string>) =>
  h.svg
    .class("icon")
    .attr("aria-hidden", "true")
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
    .children(paths.map((d) => h.path.attr("d", d)));

const playIcon = ["M8 5v14l11-7z"];
const pauseIcon = ["M7 4h3v16H7zM14 4h3v16h-3z"];
const previousIcon = ["M19 20 9 12l10-8v16z", "M5 19V5"];
const nextIcon = ["m5 4 10 8-10 8V4z", "M19 5v14"];
const shuffleIcon = ["M16 3h5v5", "M4 20 21 3", "M21 16v5h-5", "m15 15 6 6", "m4 4 5 5"];
const repeatIcon = [
  "m17 2 4 4-4 4",
  "M3 11v-1a4 4 0 0 1 4-4h14",
  "m7 22-4-4 4-4",
  "M21 13v1a4 4 0 0 1-4 4H3",
];
const volumeIcon = ["M11 5 6 9H2v6h4l5 4V5z", "M15.5 8.5a5 5 0 0 1 0 7"];
const muteIcon = ["M11 5 6 9H2v6h4l5 4V5z", "m22 9-6 6", "m16 9 6 6"];
const queueIcon = ["M8 6h13M8 12h13M8 18h13", "M3 6h.01M3 12h.01M3 18h.01"];
const noteIcon = [
  "M9 18V5l12-2v13",
  "M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  "M21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
];

const repeatLabel = (mode: RepeatMode): string =>
  mode === "one"
    ? t("player.repeatOne")
    : mode === "all"
      ? t("player.repeatAll")
      : t("player.repeatOff");

const TogglePlayback = Command.make("TogglePlayback", {}, () =>
  Effect.sync(() => {
    togglePlay();
    return Component.noop;
  }),
);

const SkipNext = Command.make("SkipNext", {}, () =>
  Effect.sync(() => {
    if (!next()) seekTo(0);
    return Component.noop;
  }),
);

const SkipPrevious = Command.make("SkipPrevious", {}, () =>
  Effect.sync(() => {
    restartOrPrevious();
    return Component.noop;
  }),
);

const ToggleShuffleMode = Command.make("ToggleShuffleMode", {}, () =>
  Effect.sync(() => {
    toggleShuffle();
    return Component.noop;
  }),
);

const CycleRepeatMode = Command.make("CycleRepeatMode", {}, () =>
  Effect.sync(() => {
    cycleRepeat();
    return Component.noop;
  }),
);

const ToggleMuteOutput = Command.make("ToggleMuteOutput", {}, () =>
  Effect.sync(() => {
    toggleMute();
    return Component.noop;
  }),
);

const SeekToPosition = Command.make(
  "SeekToPosition",
  { args: { seconds: Schema.Number } },
  ({ seconds }) =>
    Effect.sync(() => {
      seekTo(seconds);
      return Component.noop;
    }),
);

const SetOutputVolume = Command.make(
  "SetOutputVolume",
  { args: { volume: Schema.Number } },
  ({ volume }) =>
    Effect.sync(() => {
      setVolume(volume);
      return Component.noop;
    }),
);

const RunShortcut = Command.make("RunShortcut", { args: { key: Schema.String } }, ({ key }) =>
  Effect.sync(() => {
    if (key === "space") togglePlay();
    if (key === "next") {
      if (!next()) seekTo(0);
    }
    if (key === "previous") restartOrPrevious();
    if (key === "louder") setVolume(player.volume() + VolumeStep);
    if (key === "quieter") setVolume(player.volume() - VolumeStep);
    if (key === "mute") toggleMute();
    if (key === "shuffle") toggleShuffle();
    if (key === "repeat") cycleRepeat();
    return Component.noop;
  }),
);

const shortcutOf = (key: {
  readonly key: string;
  readonly alt: boolean;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly editable: boolean;
  readonly repeat: boolean;
  readonly defaultPrevented: boolean;
}): string | undefined => {
  if (key.defaultPrevented || key.editable || key.ctrl || key.meta || key.repeat) return undefined;
  if (key.key === " ") return "space";
  if (key.alt && key.key === "ArrowRight") return "next";
  if (key.alt && key.key === "ArrowLeft") return "previous";
  if (key.alt && key.key === "ArrowUp") return "louder";
  if (key.alt && key.key === "ArrowDown") return "quieter";
  if (key.alt) return undefined;
  const plain = key.key.toLowerCase();
  if (plain === "m") return "mute";
  if (plain === "s") return "shuffle";
  if (plain === "r") return "repeat";
  return undefined;
};

const changeMessage = (state: PlayerState): PlayerEvents => {
  const track = state.queue[state.order[state.cursor] ?? -1] ?? null;
  return PlayerBarMessage.ReadPlayer({
    track: nowPlaying(track),
    playing: state.playing,
    position: state.position,
    volume: state.volume,
    muted: state.muted,
    shuffle: state.shuffle,
    repeat: state.repeat,
  });
};

const playerFeed = (): Stream.Stream<PlayerEvents> =>
  player.changes().pipe(Stream.map(changeMessage));

export const PlayerBar = Html.component({
  name: "PlayerBar",
  model: Schema.Struct({
    track: NowPlaying,
    playing: Schema.Boolean,
    position: Schema.Number,
    volume: Schema.Number,
    muted: Schema.Boolean,
    shuffle: Schema.Boolean,
    repeat: Repeat,
  }),
  message: PlayerBarMessage,
  restore: false,
}).make({
  init: () => ({
    track: nowPlaying(player.current()),
    playing: player.playing(),
    position: player.position(),
    volume: player.volume(),
    muted: player.muted(),
    shuffle: player.shuffle(),
    repeat: player.repeat(),
  }),
  update: ($, message) =>
    PlayerBarMessage.match(message, {
      ReadPlayer: ({ track, playing, position, volume, muted, shuffle, repeat }) => ({
        track,
        playing,
        position,
        volume,
        muted,
        shuffle,
        repeat,
      }),
      ClickedToggle: () => $.run(TogglePlayback.make()),
      ClickedNext: () => $.run(SkipNext.make()),
      ClickedPrevious: () => $.run(SkipPrevious.make()),
      ClickedShuffle: () => $.run(ToggleShuffleMode.make()),
      ClickedRepeat: () => $.run(CycleRepeatMode.make()),
      ClickedMute: () => $.run(ToggleMuteOutput.make()),
      Sought: ({ seconds }) => $.run(SeekToPosition.make({ seconds })),
      ChangedVolume: ({ volume }) => $.run(SetOutputVolume.make({ volume })),
      PressedShortcut: ({ key }) => $.run(RunShortcut.make({ key })),
    }),
  subscriptions: () => [
    Subscription.make("player", playerFeed()),
    HtmlSubscription.onDocument(
      "keydown",
      (key) => {
        const shortcut = shortcutOf(key);
        if (shortcut === undefined) return undefined;
        return PlayerBarMessage.PressedShortcut({ key: shortcut });
      },
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const track = model.track;
    if (track === null) return h.span.attr("hidden", "");
    const durationMs = Math.max(track.durationMs, 1000);
    const duration = durationMs / 1000;
    const cover =
      track.coverId === null
        ? h.div
            .class("player-cover", "player-cover--empty")
            .attr("aria-hidden", "true")
            .children(icon(h, noteIcon))
        : h.img.class("player-cover").attrs({
            src: api.urls.cover("album", track.coverId),
            alt: t("player.cover"),
            loading: "lazy",
          });
    return h.footer.class("player").children(
      h.div.class("player-now").children(
        cover,
        h.div.class("player-meta").children(
          h.span.class("player-title").children(track.title),
          h.small.class("player-artists").children(track.artists),
          track.albumId === null
            ? h.span.attr("hidden", "")
            : h.a
                .class("player-album")
                .attr("href", `/albums/${track.albumId}`)
                .children(track.albumTitle ?? ""),
        ),
      ),
      h.div.class("player-center").children(
        h.div.class("player-buttons").children(
          h.button
            .attr("type", "button")
            .class("player-btn", model.shuffle && "active")
            .attr("aria-pressed", model.shuffle ? "true" : "false")
            .attr("aria-label", t("player.shuffle"))
            .attr("title", t("player.shuffle"))
            .on("click", PlayerBarMessage.ClickedShuffle())
            .children(icon(h, shuffleIcon)),
          h.button
            .attr("type", "button")
            .class("player-btn")
            .attr("aria-label", t("player.previous"))
            .attr("title", t("player.previous"))
            .on("click", PlayerBarMessage.ClickedPrevious())
            .children(icon(h, previousIcon)),
          h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--play")
            .attr("aria-label", model.playing ? t("player.pause") : t("player.play"))
            .attr("title", model.playing ? t("player.pause") : t("player.play"))
            .on("click", PlayerBarMessage.ClickedToggle())
            .children(icon(h, model.playing ? pauseIcon : playIcon)),
          h.button
            .attr("type", "button")
            .class("player-btn")
            .attr("aria-label", t("player.next"))
            .attr("title", t("player.next"))
            .on("click", PlayerBarMessage.ClickedNext())
            .children(icon(h, nextIcon)),
          h.button
            .attr("type", "button")
            .class("player-btn", model.repeat !== "off" && "active")
            .attr("aria-pressed", model.repeat !== "off" ? "true" : "false")
            .attr("aria-label", repeatLabel(model.repeat))
            .attr("title", repeatLabel(model.repeat))
            .on("click", PlayerBarMessage.ClickedRepeat())
            .children(
              icon(h, repeatIcon),
              model.repeat === "one"
                ? h.span.class("player-badge").attr("aria-hidden", "true").children("1")
                : h.span.attr("hidden", ""),
            ),
        ),
        h.div.class("player-seek").children(
          h.span.class("player-time").children(clock(model.position)),
          h.input
            .class("player-range")
            .attr("type", "range")
            .attr("min", "0")
            .attr("max", String(Math.round(duration)))
            .attr("step", "1")
            .attr("aria-label", t("player.seek"))
            .value(String(Math.min(Math.round(model.position), Math.round(duration))))
            .on("input", ({ value }) => PlayerBarMessage.Sought({ seconds: Number(value) })),
          h.span.class("player-time").children(clock(duration)),
        ),
      ),
      h.div.class("player-extras").children(
        h.button
          .attr("type", "button")
          .class("player-btn")
          .attr("aria-pressed", model.muted ? "true" : "false")
          .attr("aria-label", model.muted ? t("player.unmute") : t("player.mute"))
          .attr("title", model.muted ? t("player.unmute") : t("player.mute"))
          .on("click", PlayerBarMessage.ClickedMute())
          .children(icon(h, model.muted ? muteIcon : volumeIcon)),
        h.input
          .class("player-range", "player-volume")
          .attr("type", "range")
          .attr("min", "0")
          .attr("max", "1")
          .attr("step", "0.01")
          .attr("aria-label", t("player.volume"))
          .value(String(model.muted ? 0 : model.volume))
          .on("input", ({ value }) => PlayerBarMessage.ChangedVolume({ volume: Number(value) })),
        h.a
          .class("player-btn")
          .attr("href", "/queue")
          .attr("aria-label", t("player.queue", { count: player.queue().length }))
          .attr("title", t("player.queue", { count: player.queue().length }))
          .children(icon(h, queueIcon)),
      ),
    );
  },
});
