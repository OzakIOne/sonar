import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import type { Track } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { api } from "../lib/client.ts";
import {
  cycleRate,
  cycleRepeat,
  jumpTo,
  next,
  player,
  previous,
  removeAt,
  retry,
  seekBy,
  seekTo,
  setVolume,
  toggleMute,
  togglePlay,
  toggleShuffle,
  type PlaybackStatus,
  type PlayerState,
  type RepeatMode,
} from "../lib/player.ts";

const t = createTranslator("fr");

const Repeat = Schema.Literals(["off", "all", "one"]);
const Status = Schema.Literals(["idle", "loading", "ready", "error"]);

const VolumeStep = 0.05;
const SkipSeconds = 10;
const UpNextLimit = 12;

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

const UpNextEntry = Schema.Struct({
  position: Schema.Number,
  trackId: Schema.String,
  title: Schema.String,
  artists: Schema.String,
  durationMs: Schema.Number,
});

type UpNext = typeof UpNextEntry.Type;

export const PlayerBarMessage = UiSchema.TaggedEnum({
  ReadPlayer: {
    track: NowPlaying,
    playing: Schema.Boolean,
    status: Status,
    position: Schema.Number,
    buffered: Schema.Number,
    volume: Schema.Number,
    muted: Schema.Boolean,
    rate: Schema.Number,
    shuffle: Schema.Boolean,
    repeat: Repeat,
    upNext: Schema.Array(UpNextEntry),
    queueLength: Schema.Number,
    currentIndex: Schema.Number,
    queueRemainingMs: Schema.Number,
    nextTitle: Schema.NullOr(Schema.String),
  },
  ClickedToggle: {},
  ClickedNext: {},
  ClickedPrevious: {},
  ClickedShuffle: {},
  ClickedRepeat: {},
  ClickedMute: {},
  ClickedRate: {},
  ClickedRetry: {},
  ClickedQueue: {},
  ClickedHelp: {},
  ClickedPanelClose: {},
  ClickedDuration: {},
  SeekedBackward: {},
  SeekedForward: {},
  StartedScrub: { seconds: Schema.Number },
  CommittedScrub: { seconds: Schema.Number },
  ChangedVolume: { volume: Schema.Number },
  JumpedTo: { position: Schema.Number },
  RemovedFromQueue: { position: Schema.Number },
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

const upNextOf = (state: PlayerState): ReadonlyArray<UpNext> =>
  state.order.slice(state.cursor + 1, state.cursor + 1 + UpNextLimit).flatMap((position) => {
    const track = state.queue[position];
    if (track === undefined) return [];
    return [
      {
        position,
        trackId: track.id,
        title: track.title,
        artists: track.artists.map((artist) => artist.name).join(" · "),
        durationMs: track.durationMs,
      },
    ];
  });

const currentIndexOf = (state: PlayerState): number => (state.cursor >= 0 ? state.cursor + 1 : 0);

const queueRemainingOf = (state: PlayerState): number =>
  state.order
    .slice(state.cursor + 1)
    .reduce((total, position) => total + (state.queue[position]?.durationMs ?? 0), 0);

const nextTrackOf = (state: PlayerState): string | null =>
  state.queue[state.order[state.cursor + 1] ?? -1]?.title ?? null;

const clock = (seconds: number): string => {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}:${String(total % 60).padStart(2, "0")}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${String(
    total % 60,
  ).padStart(2, "0")}`;
};

const percent = (value: number, total: number): number => {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(100, Math.max(0, (value / total) * 100));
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
const volumeLowIcon = ["M11 5 6 9H2v6h4l5 4V5z", "M15.5 9.5a4 4 0 0 1 0 5"];
const volumeHighIcon = [
  "M11 5 6 9H2v6h4l5 4V5z",
  "M15.5 9.5a4 4 0 0 1 0 5",
  "M18.5 6.5a8 8 0 0 1 0 11",
];
const muteIcon = ["M11 5 6 9H2v6h4l5 4V5z", "m22 9-6 6", "m16 9 6 6"];
const queueIcon = ["M8 6h13M8 12h13M8 18h13", "M3 6h.01M3 12h.01M3 18h.01"];
const noteIcon = [
  "M9 18V5l12-2v13",
  "M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  "M21 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
];
const rewindIcon = ["M11 19 3 12l8-7v14z", "M21 19l-8-7 8-7v14z"];
const forwardIcon = ["m13 5 8 7-8 7V5z", "M3 5l8 7-8 7V5z"];
const helpIcon = [
  "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z",
  "M9.1 9a3 3 0 1 1 4.2 2.7c-.8.4-1.3 1.2-1.3 2.1v.2",
  "M12 17h.01",
];
const closeIcon = ["m18 6-12 12", "m6 6 12 12"];
const errorIcon = ["M12 8v5", "M12 16h.01", "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z"];

const volumeIconOf = (muted: boolean, volume: number): ReadonlyArray<string> =>
  muted || volume === 0 ? muteIcon : volume < 0.5 ? volumeLowIcon : volumeHighIcon;

const repeatLabel = (mode: RepeatMode): string =>
  mode === "one"
    ? t("player.repeatOne")
    : mode === "all"
      ? t("player.repeatAll")
      : t("player.repeatOff");

const rateNumber = (rate: number): string =>
  Number.isInteger(rate) ? String(rate) : String(rate).replace(".", ",");

const rateLabel = (rate: number): string => `${rateNumber(rate)}×`;

const TogglePlayback = Command.make("TogglePlayback", {}, () =>
  Effect.sync(() => {
    togglePlay();
    return Component.noop;
  }),
);

const SkipNext = Command.make("SkipNext", {}, () =>
  Effect.sync(() => {
    next();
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

export const CyclePlaybackRate = Command.make("CyclePlaybackRate", {}, () =>
  Effect.sync(() => {
    cycleRate();
    return Component.noop;
  }),
);

const ToggleMuteOutput = Command.make("ToggleMuteOutput", {}, () =>
  Effect.sync(() => {
    toggleMute();
    return Component.noop;
  }),
);

export const RetryStream = Command.make("RetryStream", {}, () =>
  Effect.sync(() => {
    retry();
    return Component.noop;
  }),
);

export const SeekToPosition = Command.make(
  "SeekToPosition",
  { args: { seconds: Schema.Number } },
  ({ seconds }) =>
    Effect.sync(() => {
      seekTo(seconds);
      return Component.noop;
    }),
);

export const SeekBySeconds = Command.make(
  "SeekBySeconds",
  { args: { delta: Schema.Number } },
  ({ delta }) =>
    Effect.sync(() => {
      seekBy(delta);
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

export const JumpToQueuePosition = Command.make(
  "JumpToQueuePosition",
  { args: { position: Schema.Number } },
  ({ position }) =>
    Effect.sync(() => {
      jumpTo(position);
      return Component.noop;
    }),
);

export const RemoveQueuePosition = Command.make(
  "RemoveQueuePosition",
  { args: { position: Schema.Number } },
  ({ position }) =>
    Effect.sync(() => {
      removeAt(position);
      return Component.noop;
    }),
);

const RunShortcut = Command.make("RunShortcut", { args: { key: Schema.String } }, ({ key }) =>
  Effect.sync(() => {
    if (key === "space") togglePlay();
    if (key === "next") next();
    if (key === "previous") restartOrPrevious();
    if (key === "louder") setVolume(player.volume() + VolumeStep);
    if (key === "quieter") setVolume(player.volume() - VolumeStep);
    if (key === "mute") toggleMute();
    if (key === "shuffle") toggleShuffle();
    if (key === "repeat") cycleRepeat();
    if (key === "rate") cycleRate();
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
  if (key.key === "Escape") return "escape";
  if (key.key === "?") return "help";
  const plain = key.key.toLowerCase();
  if (plain === "m") return "mute";
  if (plain === "s") return "shuffle";
  if (plain === "r") return "repeat";
  if (plain === "f") return "queue";
  if (plain === "v") return "rate";
  return undefined;
};

const changeMessage = (state: PlayerState): PlayerEvents => {
  const track = state.queue[state.order[state.cursor] ?? -1] ?? null;
  return PlayerBarMessage.ReadPlayer({
    track: nowPlaying(track),
    playing: state.playing,
    status: state.status,
    position: state.position,
    buffered: state.buffered,
    volume: state.volume,
    muted: state.muted,
    rate: state.rate,
    shuffle: state.shuffle,
    repeat: state.repeat,
    upNext: upNextOf(state),
    queueLength: state.queue.length,
    currentIndex: currentIndexOf(state),
    queueRemainingMs: queueRemainingOf(state),
    nextTitle: nextTrackOf(state),
  });
};

const playerFeed = (): Stream.Stream<PlayerEvents> =>
  player.changes().pipe(Stream.map(changeMessage));

const statusLabel = (status: PlaybackStatus, playing: boolean): string => {
  if (status === "error") return t("player.failed");
  if (status === "loading") return t("player.buffering");
  return playing ? t("player.pause") : t("player.play");
};

export const PlayerBar = Html.component({
  name: "PlayerBar",
  model: Schema.Struct({
    track: NowPlaying,
    playing: Schema.Boolean,
    status: Status,
    position: Schema.Number,
    buffered: Schema.Number,
    volume: Schema.Number,
    muted: Schema.Boolean,
    rate: Schema.Number,
    shuffle: Schema.Boolean,
    repeat: Repeat,
    upNext: Schema.Array(UpNextEntry),
    queueLength: Schema.Number,
    currentIndex: Schema.Number,
    queueRemainingMs: Schema.Number,
    nextTitle: Schema.NullOr(Schema.String),
    scrub: Schema.NullOr(Schema.Number),
    showRemaining: Schema.Boolean,
    queueOpen: Schema.Boolean,
    helpOpen: Schema.Boolean,
  }),
  message: PlayerBarMessage,
  restore: false,
}).make({
  init: () => {
    const state = player.state();
    return {
      track: nowPlaying(player.current()),
      playing: state.playing,
      status: state.status,
      position: state.position,
      buffered: state.buffered,
      volume: state.volume,
      muted: state.muted,
      rate: state.rate,
      shuffle: state.shuffle,
      repeat: state.repeat,
      upNext: upNextOf(state),
      queueLength: state.queue.length,
      currentIndex: currentIndexOf(state),
      queueRemainingMs: queueRemainingOf(state),
      nextTitle: nextTrackOf(state),
      scrub: null,
      showRemaining: false,
      queueOpen: false,
      helpOpen: false,
    };
  },
  update: ($, message) =>
    PlayerBarMessage.match(message, {
      ReadPlayer: (played) =>
        $.evolve({
          ...played,
          scrub: played.track?.trackId === $.model.track?.trackId ? $.model.scrub : null,
        }),
      ClickedToggle: () => $.run(TogglePlayback.make()),
      ClickedNext: () => $.run(SkipNext.make()),
      ClickedPrevious: () => $.run(SkipPrevious.make()),
      ClickedShuffle: () => $.run(ToggleShuffleMode.make()),
      ClickedRepeat: () => $.run(CycleRepeatMode.make()),
      ClickedMute: () => $.run(ToggleMuteOutput.make()),
      ClickedRate: () => $.run(CyclePlaybackRate.make()),
      ClickedRetry: () => $.run(RetryStream.make()),
      ClickedQueue: () => $.evolve({ queueOpen: !$.model.queueOpen, helpOpen: false }),
      ClickedHelp: () => $.evolve({ helpOpen: !$.model.helpOpen, queueOpen: false }),
      ClickedPanelClose: () => $.evolve({ queueOpen: false, helpOpen: false }),
      ClickedDuration: () => $.evolve({ showRemaining: !$.model.showRemaining }),
      SeekedBackward: () => $.run(SeekBySeconds.make({ delta: -SkipSeconds })),
      SeekedForward: () => $.run(SeekBySeconds.make({ delta: SkipSeconds })),
      StartedScrub: ({ seconds }) => $.evolve({ scrub: seconds }),
      CommittedScrub: ({ seconds }) =>
        $.evolve({ scrub: null }).run(SeekToPosition.make({ seconds })),
      ChangedVolume: ({ volume }) => $.run(SetOutputVolume.make({ volume })),
      JumpedTo: ({ position }) =>
        $.evolve({ queueOpen: false }).run(JumpToQueuePosition.make({ position })),
      RemovedFromQueue: ({ position }) => $.run(RemoveQueuePosition.make({ position })),
      PressedShortcut: ({ key }) =>
        key === "escape"
          ? $.evolve({ queueOpen: false, helpOpen: false })
          : key === "queue"
            ? $.evolve({ queueOpen: !$.model.queueOpen, helpOpen: false })
            : key === "help"
              ? $.evolve({ helpOpen: !$.model.helpOpen, queueOpen: false })
              : $.run(RunShortcut.make({ key })),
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
    const shown = model.scrub ?? model.position;
    const effectiveVolume = model.muted ? 0 : model.volume;
    const hasNext = model.nextTitle !== null || model.repeat !== "off";
    const nextLabel =
      model.nextTitle === null ? t("player.next") : t("player.nextUp", { title: model.nextTitle });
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
    const playButton =
      model.status === "error"
        ? h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--play", "player-btn--error")
            .attr("aria-label", t("player.retry"))
            .attr("title", t("player.retry"))
            .on("click", PlayerBarMessage.ClickedRetry())
            .children(icon(h, errorIcon))
        : h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--play", model.status === "loading" && "loading")
            .attr("aria-label", model.playing ? t("player.pause") : t("player.play"))
            .attr("title", model.playing ? t("player.pause") : t("player.play"))
            .attr("aria-keyshortcuts", "Space")
            .on("click", PlayerBarMessage.ClickedToggle())
            .children(icon(h, model.playing ? pauseIcon : playIcon));
    const durationLabel =
      model.showRemaining && Number.isFinite(duration)
        ? `-${clock(Math.max(0, duration - shown))}`
        : clock(duration);
    return h.footer.class("player").children(
      h.span
        .class("visually-hidden")
        .attr("role", "status")
        .attr("aria-live", "polite")
        .children(
          model.currentIndex > 0
            ? `${t("player.position", { index: model.currentIndex, total: model.queueLength })} — ${track.title} — ${statusLabel(model.status, model.playing)}`
            : `${track.title} — ${statusLabel(model.status, model.playing)}`,
        ),
      h.div.class("player-now").children(
        cover,
        h.div.class("player-meta").children(
          h.span.class("player-title").attr("title", track.title).children(track.title),
          h.div.class("player-byline").children(
            h.small.class("player-artists").children(track.artists),
            track.albumId === null
              ? h.span.attr("hidden", "")
              : h.a
                  .class("player-album")
                  .attr("href", `/albums/${track.albumId}`)
                  .children(track.albumTitle ?? ""),
          ),
          model.queueLength > 1
            ? h.span
                .class("player-position")
                .attr(
                  "title",
                  t("player.position", { index: model.currentIndex, total: model.queueLength }),
                )
                .children(`${model.currentIndex} / ${model.queueLength}`)
            : h.span.attr("hidden", ""),
        ),
      ),
      h.div.class("player-center").children(
        h.div.class("player-transport").children(
          h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--mode", model.shuffle && "active")
            .attr("aria-pressed", model.shuffle ? "true" : "false")
            .attr("aria-label", t("player.shuffle"))
            .attr("aria-keyshortcuts", "S")
            .attr("title", t("player.shuffle"))
            .on("click", PlayerBarMessage.ClickedShuffle())
            .children(icon(h, shuffleIcon)),
          h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--step")
            .attr("aria-label", t("player.previous"))
            .attr("aria-keyshortcuts", "Alt+ArrowLeft")
            .attr("title", t("player.previous"))
            .on("click", PlayerBarMessage.ClickedPrevious())
            .children(icon(h, previousIcon)),
          h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--skip")
            .attr("aria-label", t("player.seekBack"))
            .attr("title", t("player.seekBack"))
            .on("click", PlayerBarMessage.SeekedBackward())
            .children(icon(h, rewindIcon)),
          playButton,
          h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--skip")
            .attr("aria-label", t("player.seekForward"))
            .attr("title", t("player.seekForward"))
            .on("click", PlayerBarMessage.SeekedForward())
            .children(icon(h, forwardIcon)),
          h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--step")
            .attr("aria-disabled", hasNext ? "false" : "true")
            .attr("aria-label", nextLabel)
            .attr("aria-keyshortcuts", "Alt+ArrowRight")
            .attr("title", nextLabel)
            .on("click", PlayerBarMessage.ClickedNext())
            .children(icon(h, nextIcon)),
          h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--mode", model.repeat !== "off" && "active")
            .attr("aria-pressed", model.repeat !== "off" ? "true" : "false")
            .attr("aria-label", repeatLabel(model.repeat))
            .attr("aria-keyshortcuts", "R")
            .attr("title", repeatLabel(model.repeat))
            .on("click", PlayerBarMessage.ClickedRepeat())
            .children(
              icon(h, repeatIcon),
              model.repeat === "one"
                ? h.span.class("player-badge").attr("aria-hidden", "true").children("1")
                : h.span.attr("hidden", ""),
            ),
        ),
        h.div.class("player-timeline").children(
          h.span.class("player-time").children(clock(shown)),
          h.div.class("player-seek-bar").children(
            h.div
              .class("player-seek-track")
              .attr("aria-hidden", "true")
              .children(
                h.div
                  .class("player-seek-buffer")
                  .style({ width: `${percent(model.buffered, duration)}%` }),
                h.div.class("player-seek-played").style({ width: `${percent(shown, duration)}%` }),
                h.div.class("player-seek-thumb").style({ left: `${percent(shown, duration)}%` }),
              ),
            h.input
              .class("player-range", "player-range--overlay")
              .attr("type", "range")
              .attr("min", "0")
              .attr("max", String(Math.round(duration)))
              .attr("step", "1")
              .attr("aria-label", t("player.seek"))
              .attr("aria-valuetext", `${clock(shown)} / ${clock(duration)}`)
              .value(String(Math.min(Math.round(shown), Math.round(duration))))
              .on("input", ({ value }) => PlayerBarMessage.StartedScrub({ seconds: Number(value) }))
              .on("change", ({ value }) =>
                PlayerBarMessage.CommittedScrub({ seconds: Number(value) }),
              ),
          ),
          h.button
            .attr("type", "button")
            .class("player-time", "player-time--duration")
            .attr("aria-label", model.showRemaining ? t("player.elapsed") : t("player.remaining"))
            .attr("title", model.showRemaining ? t("player.elapsed") : t("player.remaining"))
            .on("click", PlayerBarMessage.ClickedDuration())
            .children(durationLabel),
        ),
      ),
      h.div.class("player-side").children(
        h.div.class("player-tools").children(
          h.button
            .attr("type", "button")
            .class("player-btn", "player-btn--rate", model.rate !== 1 && "active")
            .attr("aria-label", t("player.rateValue", { value: rateNumber(model.rate) }))
            .attr("aria-keyshortcuts", "V")
            .attr("title", t("player.rate"))
            .on("click", PlayerBarMessage.ClickedRate())
            .children(rateLabel(model.rate)),
          h.button
            .attr("type", "button")
            .class("player-btn", model.queueOpen && "active")
            .attr("aria-expanded", model.queueOpen ? "true" : "false")
            .attr("aria-label", t("player.queue", { count: model.queueLength }))
            .attr("aria-keyshortcuts", "F")
            .attr("title", t("player.queue", { count: model.queueLength }))
            .on("click", PlayerBarMessage.ClickedQueue())
            .children(
              icon(h, queueIcon),
              h.span
                .class("player-btn-badge")
                .attr("aria-hidden", "true")
                .children(String(model.queueLength)),
            ),
          h.button
            .attr("type", "button")
            .class("player-btn", model.helpOpen && "active")
            .attr("aria-expanded", model.helpOpen ? "true" : "false")
            .attr("aria-label", t("player.shortcutsTitle"))
            .attr("aria-keyshortcuts", "?")
            .attr("title", t("player.shortcutsTitle"))
            .on("click", PlayerBarMessage.ClickedHelp())
            .children(icon(h, helpIcon)),
        ),
        h.div.class("player-volume-group").children(
          h.button
            .attr("type", "button")
            .class("player-btn", model.muted && "active")
            .attr("aria-pressed", model.muted ? "true" : "false")
            .attr("aria-label", model.muted ? t("player.unmute") : t("player.mute"))
            .attr("aria-keyshortcuts", "M")
            .attr("title", model.muted ? t("player.unmute") : t("player.mute"))
            .on("click", PlayerBarMessage.ClickedMute())
            .children(icon(h, volumeIconOf(model.muted, model.volume))),
          h.input
            .class("player-range", "player-volume")
            .attr("type", "range")
            .attr("min", "0")
            .attr("max", "1")
            .attr("step", "0.01")
            .attr("aria-label", t("player.volume"))
            .attr(
              "aria-valuetext",
              t("player.volumeValue", { value: Math.round(effectiveVolume * 100) }),
            )
            .value(String(effectiveVolume))
            .on("input", ({ value }) => PlayerBarMessage.ChangedVolume({ volume: Number(value) })),
          h.span
            .class("player-volume-value")
            .attr("title", t("player.volumeValue", { value: Math.round(effectiveVolume * 100) }))
            .children(`${Math.round(effectiveVolume * 100)}%`),
        ),
      ),
      model.queueOpen
        ? h.div
            .class("player-panel", "player-panel--queue")
            .attr("role", "dialog")
            .attr("aria-label", t("player.upNext"))
            .children(
              h.div
                .class("player-panel-head")
                .children(
                  h.span.children(t("player.upNext")),
                  h.button
                    .attr("type", "button")
                    .class("player-panel-close")
                    .attr("aria-label", t("player.closePanel"))
                    .on("click", PlayerBarMessage.ClickedPanelClose())
                    .children(icon(h, closeIcon)),
                ),
              h.p.class("player-panel-summary").children(
                t("player.queueSummary", {
                  count: model.queueLength,
                  time: clock(model.queueRemainingMs / 1000),
                }),
              ),
              model.upNext.length === 0
                ? h.p.class("player-panel-empty").children(t("queue.empty"))
                : h.ol.class("player-panel-list").children(
                    model.upNext.map((entry) =>
                      h.li
                        .key(entry.trackId)
                        .class("player-panel-row")
                        .children(
                          h.button
                            .attr("type", "button")
                            .class("player-panel-title")
                            .attr("aria-label", t("player.skipTo", { title: entry.title }))
                            .on("click", PlayerBarMessage.JumpedTo({ position: entry.position }))
                            .children(
                              h.span.children(entry.title),
                              h.small.children(entry.artists),
                            ),
                          h.span
                            .class("player-panel-time")
                            .children(clock(entry.durationMs / 1000)),
                          h.button
                            .attr("type", "button")
                            .class("player-panel-remove")
                            .attr("aria-label", t("player.removeFromQueue", { title: entry.title }))
                            .on(
                              "click",
                              PlayerBarMessage.RemovedFromQueue({ position: entry.position }),
                            )
                            .children(icon(h, closeIcon)),
                        ),
                    ),
                  ),
              h.a.class("player-panel-link").attr("href", "/queue").children(t("player.fullQueue")),
            )
        : h.span.attr("hidden", ""),
      model.helpOpen
        ? h.div
            .class("player-panel", "player-panel--help")
            .attr("role", "dialog")
            .attr("aria-label", t("player.shortcutsTitle"))
            .children(
              h.div
                .class("player-panel-head")
                .children(
                  h.span.children(t("player.shortcutsTitle")),
                  h.button
                    .attr("type", "button")
                    .class("player-panel-close")
                    .attr("aria-label", t("player.closePanel"))
                    .on("click", PlayerBarMessage.ClickedPanelClose())
                    .children(icon(h, closeIcon)),
                ),
              h.p.class("player-panel-text").children(t("player.shortcuts")),
            )
        : h.span.attr("hidden", ""),
    );
  },
});
