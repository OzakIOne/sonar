import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { seekTo } from "../lib/player.ts";
import { ApiFailure, decodeFailure, fetchFailure } from "./queries.ts";
import { TrackLyrics, type LyricLine } from "./schemas.ts";

const t = createTranslator("fr");

export const activeLyricIndex = (
  lines: ReadonlyArray<typeof LyricLine.Type>,
  positionSeconds: number,
): number => {
  const positionMs = positionSeconds * 1000;
  let active = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const timeMs = lines[index]?.timeMs;
    if (timeMs !== null && timeMs !== undefined && timeMs <= positionMs) {
      active = index;
    }
  }
  return active;
};

export class GetTrackLyrics extends Query.Service<GetTrackLyrics>()("sonar/web/GetTrackLyrics", {
  args: { trackId: Schema.String },
  success: TrackLyrics,
  error: ApiFailure,
  staleTime: "5 minutes",
}) {
  static readonly layer = this.toLayer(({ trackId }) =>
    fetchFailure(() => api.library.lyrics(trackId)).pipe(
      Effect.flatMap((payload) =>
        Schema.decodeUnknownEffect(TrackLyrics)(payload).pipe(Effect.mapError(decodeFailure)),
      ),
    ),
  );
}

const SeekToLyric = Command.make(
  "lyrics/SeekToLyric",
  { args: { timeMs: Schema.Number } },
  ({ timeMs }) => Effect.sync(() => seekTo(timeMs / 1000)).pipe(Effect.as(Component.noop)),
);

const LyricsPanelMessage = UiSchema.TaggedEnum({
  ClickedClose: {},
  ClickedLine: { timeMs: Schema.Number },
});

const LyricsPanelEmits = UiSchema.TaggedEnum({
  RequestedClose: {},
});

const LyricsPanelProps = Schema.Struct({
  trackId: Schema.String,
  title: Schema.String,
  positionSeconds: Schema.Number,
});

const closeIcon = ["m18 6-12 12", "m6 6 12 12"];

export const LyricsPanel = Html.component({
  name: "LyricsPanel",
  props: LyricsPanelProps,
  model: Schema.Struct({}),
  message: LyricsPanelMessage,
  events: LyricsPanelEmits,
  restore: false,
  queries: {
    lyrics: {
      query: GetTrackLyrics,
      args: ({ props }) => ({ trackId: props.trackId }),
    },
  },
})
  .make({
    init: () => ({}),
    update: {
      ClickedClose: ($) => $.emit(LyricsPanelEmits.RequestedClose()),
      ClickedLine: ($, { timeMs }) => $.run(SeekToLyric.make({ timeMs })),
    },
    view: (h) =>
      h.aside
        .class("player-panel", "player-panel--lyrics")
        .attr("role", "dialog")
        .attr("aria-label", t("player.lyrics"))
        .children(
          h.div.class("player-panel-head").children(
            h.span.children(`${t("player.lyrics")} · ${h.props.title}`),
            h.button
              .attr("type", "button")
              .class("player-panel-close")
              .attr("aria-label", t("player.closePanel"))
              .on("click", LyricsPanelMessage.ClickedClose())
              .children(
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
                  .children(closeIcon.map((d) => h.path.attr("d", d))),
              ),
          ),
          AsyncResult.match(h.queries.lyrics, {
            onInitial: () => h.p.class("player-panel-empty").children(t("player.lyricsLoading")),
            onFailure: () => h.p.class("player-panel-empty").children(t("player.lyricsFailed")),
            onSuccess: ({ value: lyrics }) => {
              if (lyrics.source === "none" || lyrics.lines.length === 0) {
                return h.p.class("player-panel-empty").children(t("player.lyricsEmpty"));
              }
              const activeIndex = lyrics.synced
                ? activeLyricIndex(lyrics.lines, h.props.positionSeconds)
                : -1;
              return h.div.class("lyrics-panel-body").children(
                h.ol.class("lyrics-lines").children(
                  lyrics.lines.map((line, index) => {
                    const isActive = index === activeIndex;
                    const text = line.text.length > 0 ? line.text : "♪";
                    return h.li
                      .key(`${index}:${line.timeMs ?? "plain"}`)
                      .class("lyrics-line", isActive && "lyrics-line--active")
                      .attr("aria-current", isActive ? "true" : undefined)
                      .children(
                        line.timeMs !== null
                          ? h.button
                              .attr("type", "button")
                              .class("lyrics-line-btn")
                              .on("click", LyricsPanelMessage.ClickedLine({ timeMs: line.timeMs }))
                              .children(text)
                          : h.span.class("lyrics-line-text").children(text),
                      );
                  }),
                ),
                lyrics.attribution !== null &&
                  h.p
                    .class("lyrics-attribution")
                    .children(t("player.lyricsSource", { source: lyrics.attribution })),
              );
            },
          }),
        ),
  })
  .pipe(Component.provide(GetTrackLyrics.layer));
