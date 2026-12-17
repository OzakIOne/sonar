import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration } from "../lib/format.ts";
import { EmptyState, LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { type ApiFailure, decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { Video, VideoList } from "./schemas.ts";

const t = createTranslator("fr");

const styles = {
  layout: css.class({
    display: "grid",
    gridTemplateColumns: "minmax(0, 2fr) minmax(240px, 1fr)",
    gap: "4",
    alignItems: "start",
    mobile: {
      gridTemplateColumns: "minmax(0, 1fr)",
    },
  }),
  stage: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
    minWidth: "0",
  }),
  player: css.class({
    width: "full",
    maxHeight: "70dvh",
    backgroundColor: "black",
    borderRadius: "sm",
  }),
  meta: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "sm",
  }),
  list: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
    maxHeight: "70dvh",
    overflowY: "auto",
  }),
  item: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    width: "full",
    paddingInline: "2",
    paddingBlock: "2",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundColor: "transparent",
    color: "fg",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
  }),
  active: css.class({
    backgroundColor: "surface2",
    borderColor: "accent",
  }),
  title: css.class({
    fontSize: "sm",
    fontWeight: "medium",
  }),
  detail: css.class({
    color: "fgMuted",
    fontSize: "xs",
    whiteSpace: "nowrap",
  }),
};

const VideosQuery = Query.make({
  name: "videos/ListVideos",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.library.videos({ limit: 200 })).pipe(
      Effect.flatMap(decodeInto(VideoList)),
    ),
  keys: () => [sonarKeys("videos")],
  staleTime: 30_000,
});

const videosUiMachine = valueMachine({
  name: "videos-ui",
  schema: Schema.Struct({
    selectedId: Schema.NullOr(Schema.String),
  }),
  initial: { selectedId: null },
  events: {
    Select: { id: Schema.String },
  },
  on: {
    Select: (state, { id }) => ({ ...state, selectedId: id }),
  },
});

const failureOf = <Value>(
  result: AsyncResult.AsyncResult<Value, ApiFailure>,
): ApiFailure | undefined =>
  AsyncResult.isFailure(result) ? Option.getOrUndefined(AsyncResult.error(result)) : undefined;

const durationLabel = (video: typeof Video.Type): string =>
  `${formatDuration(video.durationMs / 1000)} · ${t("videos.resolution", {
    width: video.width,
    height: video.height,
  })}`;

export const VideosPage = component(() =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const result = yield* VideosQuery.use(() => ({}));
    const uiState = yield* useMachine(videosUiMachine);

    const videos = computed(() => {
      const current = result();
      return AsyncResult.isSuccess(current) ? current.value.items : [];
    });
    const failure = computed(() => failureOf(result()));
    const selected = computed(() => {
      const list = videos();
      const id = uiState.value().selectedId;
      return list.find((video) => video.id === id) ?? list[0] ?? null;
    });

    const onRetry = () => {
      void run(reactivity.invalidate([sonarKeys("videos")]));
    };

    return h.section(
      { class: `videos ${ui.page}` },
      Show({
        when: () => failure() !== undefined,
        children: () => LoadError({ message: t("videos.loadFailed"), onRetry }),
        fallback: Show({
          when: () => AsyncResult.isSuccess(result()),
          fallback: SkeletonRows(4),
          children: () => {
            if (videos().length === 0) {
              return EmptyState({
                title: t("videos.emptyTitle"),
                text: t("videos.emptyText"),
              });
            }
            return h.div(
              { class: styles.layout },
              h.div({ class: `panel ${ui.card} ${styles.stage}` }, () => {
                const active = selected();
                if (active === null) return null;
                return h.div(
                  { class: styles.stage },
                  h.el("video", {
                    class: styles.player,
                    controls: true,
                    preload: "metadata",
                    src: api.urls.videoStream(active.id),
                    "aria-label": t("videos.playerLabel"),
                    title: active.title,
                  }),
                  h.h2({ class: ui.sectionTitle }, active.title),
                  h.p({ class: styles.meta }, durationLabel(active)),
                );
              }),
              h.div(
                { class: `panel ${ui.card} ${ui.stack}` },
                h.div(
                  { class: ui.rowBetween },
                  h.h2({ class: ui.sectionTitle }, t("videos.listTitle")),
                  h.span({ class: `muted ${ui.muted}` }, () =>
                    countLabel({ count: videos().length, noun: "clips" }),
                  ),
                ),
                h.div(
                  {
                    class: styles.list,
                    role: "list",
                    "aria-label": t("videos.listLabel"),
                  },
                  For({
                    each: videos,
                    key: (video) => video.id,
                    children: (video) =>
                      h.button(
                        {
                          type: "button",
                          class: [
                            styles.item,
                            () => (selected()?.id === video.id ? styles.active : undefined),
                          ],
                          "aria-label": t("videos.playLabel", { title: video.title }),
                          onClick: () => uiState.send.Select({ id: video.id }),
                        },
                        h.span({ class: styles.title }, video.title),
                        h.span({ class: styles.detail }, durationLabel(video)),
                      ),
                  }),
                ),
              ),
            );
          },
        }),
      }),
    );
  }),
);
