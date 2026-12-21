import { createTranslator } from "@sonar/i18n";
import { Effect, Predicate, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { Query } from "sigil/query";
import { component } from "sigil/render";
import { computed, type Accessor } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { seekTo } from "../lib/player.ts";
import { SvgIcon } from "./page-kit.ts";
import { decodeFailure, fetchFailure } from "./queries.ts";
import { TrackLyrics, type LyricLine } from "./schemas.ts";

const t = createTranslator("fr");

const closeIcon = ["m18 6-12 12", "m6 6 12 12"];

const styles = {
  body: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
    overflowY: "auto",
    padding: "3",
  }),
  lines: css.class({ listStyle: "none", margin: "0", padding: "0", display: "grid", gap: "1" }),
  line: css.class({
    "& > *": {
      display: "block",
      width: "100%",
      textAlign: "start",
      background: "none",
      border: "0",
      paddingBlock: "1",
      paddingInline: "2",
      borderRadius: "sm",
      color: "inherit",
      font: "inherit",
      lineHeight: 1.45,
    },
    "& > button": { cursor: "pointer" },
    "& > button:is(:hover, :focus-visible)": { background: "surface2" },
    "&:not([aria-current='true']) > button:is(:hover, :focus-visible)": { color: "fg" },
    "&[aria-current='true'] > *": { color: "accent", fontWeight: "semibold" },
  }),
  attribution: css.class({
    margin: "0",
    fontSize: "xs",
    color: "inherit",
    borderTop: "1px solid",
    borderTopColor: "border",
    paddingTop: "2",
  }),
};

const read = <Value>(value: Value | Accessor<Value>): Value =>
  Predicate.isFunction(value) ? value() : value;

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

export const GetTrackLyrics = Query.make({
  name: "sonar/web/GetTrackLyrics",
  arg: Schema.Struct({ trackId: Schema.String }),
  lookup: ({ trackId }) =>
    fetchFailure(() => api.library.lyrics(trackId)).pipe(
      Effect.flatMap((payload) =>
        Schema.decodeUnknownEffect(TrackLyrics)(payload).pipe(Effect.mapError(decodeFailure)),
      ),
    ),
  staleTime: 300_000,
});

export interface LyricsPanelProps {
  readonly trackId: string | Accessor<string>;
  readonly title: string | Accessor<string>;
  readonly positionSeconds: number | Accessor<number>;
  readonly onClose?: (() => void) | undefined;
}

export const LyricsPanel = component((props: LyricsPanelProps) =>
  Effect.gen(function* () {
    const lyrics = yield* GetTrackLyrics.use(() => ({ trackId: read(props.trackId) }));

    return h.aside(
      {
        class: `player-panel player-panel--lyrics`,
        role: "dialog",
        "aria-label": t("player.lyrics"),
      },
      h.div(
        { class: `player-panel-head` },
        h.span(() => `${t("player.lyrics")} · ${read(props.title)}`),
        h.button(
          {
            type: "button",
            class: `player-panel-close`,
            "aria-label": t("player.closePanel"),
            onClick: () => {
              props.onClose?.();
            },
          },
          SvgIcon(closeIcon),
        ),
      ),
      () =>
        AsyncResult.match(lyrics(), {
          onInitial: () => h.p({ class: `player-panel-empty` }, t("player.lyricsLoading")),
          onFailure: () => h.p({ class: `player-panel-empty` }, t("player.lyricsFailed")),
          onSuccess: ({ value: data }) => {
            if (data.source === "none" || data.lines.length === 0) {
              return h.p({ class: `player-panel-empty` }, t("player.lyricsEmpty"));
            }
            const activeIndex = computed(() =>
              data.synced ? activeLyricIndex(data.lines, read(props.positionSeconds)) : -1,
            );
            return h.div(
              { class: `lyrics-panel-body ${styles.body}` },
              h.ol(
                { class: `lyrics-lines ${styles.lines}` },
                ...data.lines.map((line, index) => {
                  const lineText = line.text.length > 0 ? line.text : "♪";
                  return h.li(
                    {
                      class: [
                        `lyrics-line ${styles.line}`,
                        () => activeIndex() === index && `lyrics-line--active`,
                      ],
                      "aria-current": () => (activeIndex() === index ? "true" : undefined),
                    },
                    line.timeMs !== null
                      ? h.button(
                          {
                            type: "button",
                            class: `lyrics-line-btn`,
                            onClick: () => {
                              if (line.timeMs !== null) seekTo(line.timeMs / 1000);
                            },
                          },
                          lineText,
                        )
                      : h.span({ class: "lyrics-line-text" }, lineText),
                  );
                }),
              ),
              data.attribution !== null
                ? h.p(
                    { class: `lyrics-attribution ${styles.attribution}` },
                    t("player.lyricsSource", { source: data.attribution }),
                  )
                : null,
            );
          },
        }),
    );
  }),
);
