import { Command, Component, Mount, Query, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import type { Track as ApiTrack } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import type { MessageKey } from "@sonar/i18n";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { playQueue, player } from "../lib/player.ts";
import { DownloadButton } from "./download-button.ts";
import { TagEditor } from "./tag-editor.ts";

const t = createTranslator("fr");

const translate = (
  key: MessageKey,
  params: Readonly<Record<string, string | number>> = {},
): string => t(key, params);

const artistRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  role: Schema.optional(Schema.NullOr(Schema.String)),
});

const tagSchema = Schema.Struct({
  id: Schema.String,
  facet: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  color: Schema.NullOr(Schema.String),
  hidden: Schema.Boolean,
  parents: Schema.Array(Schema.String),
  aliases: Schema.Array(Schema.String),
});

const trackSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  albumId: Schema.String,
  albumTitle: Schema.String,
  coverId: Schema.NullOr(Schema.String),
  artists: Schema.Array(artistRef),
  trackNo: Schema.NullOr(Schema.Number),
  discNo: Schema.NullOr(Schema.Number),
  durationMs: Schema.Number,
  addedAt: Schema.String,
  releaseDate: Schema.NullOr(Schema.String),
  isrc: Schema.NullOr(Schema.String),
  mbid: Schema.NullOr(Schema.String),
  path: Schema.String,
  format: Schema.String,
  bitRate: Schema.NullOr(Schema.Number),
  sampleRate: Schema.NullOr(Schema.Number),
  channels: Schema.NullOr(Schema.Number),
  sizeBytes: Schema.Number,
  explicit: Schema.Boolean,
  playCount: Schema.Number,
  lastPlayedAt: Schema.NullOr(Schema.String),
  version: Schema.optional(Schema.NullOr(Schema.String)),
});

const versionSchema = Schema.Struct({ version: Schema.String });

export type Track = typeof trackSchema.Type;

type LibraryPhase = "loading" | "ready" | "signed-out" | "error";

const signedOut = (cause: unknown): boolean =>
  cause instanceof SonarApiError ? cause.status === 401 : false;

const crashText = (error: unknown): string =>
  error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Erreur inattendue";

const describeArtists = (sources: ReadonlyArray<{ readonly name: string }>): string =>
  sources.map((source) => source.name).join(" · ");

const secondsOf = (milliseconds: number): string => `${Math.round(milliseconds / 1000)}s`;

const sorts = [
  { value: "-addedAt", label: "Récents" },
  { value: "title", label: "Titre" },
  { value: "artist", label: "Artiste" },
  { value: "-playCount", label: "Écoutés" },
] as const;

const SortOption = Schema.Literals(["-addedAt", "title", "artist", "-playCount"]);

const SortOptionGuard = Schema.is(SortOption);

export class ListTracks extends Query.Service<ListTracks>()("catalogue/ListTracks", {
  args: {
    q: Schema.optional(Schema.String),
    sort: Schema.String,
    tagId: Schema.optional(Schema.String),
    limit: Schema.Number,
    offset: Schema.Number,
  },
  success: Schema.Struct({ items: Schema.Array(Schema.Unknown), total: Schema.Number }),
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer((args) =>
    Effect.promise(() =>
      api.library.tracks({
        q: args.q,
        sort: args.sort,
        tagId: args.tagId,
        limit: args.limit,
        offset: args.offset === 0 ? undefined : args.offset,
      }),
    ).pipe(Effect.orDie),
  );
}

export class ListTags extends Query.Service<ListTags>()("catalogue/ListTags", {
  args: {},
  success: Schema.Struct({ items: Schema.Array(tagSchema) }),
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(() =>
    Effect.promise(() => api.tags.list({ limit: 200, sort: "facet" })).pipe(Effect.orDie),
  );
}

export class GetVersion extends Query.Service<GetVersion>()("catalogue/GetVersion", {
  args: {},
  success: versionSchema,
  staleTime: "1 minute",
}) {
  static readonly layer = this.toLayer(() =>
    Effect.promise(() => api.system.version()).pipe(Effect.orDie),
  );
}

export const LibraryPageMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String },
  SelectedSort: { sort: SortOption },
  SelectedTagFilter: { tagId: Schema.String },
  ClickedPlay: { index: Schema.Number },
  ClickedTrackTags: { trackId: Schema.String },
  ClickedLoadMore: {},
  PressedFocusSearch: {},
  CompletedFocusLibrarySearch: {},
  PressedNext: {},
  PressedPrevious: {},
  PressedPlaySelected: {},
  FailedSession: {},
  FailedLoadMore: { message: Schema.String },
  SucceededLoadMore: { items: Schema.Array(Schema.Unknown), total: Schema.Number },
  StartedPlayback: {},
});

export const LoadMoreTracks = Command.make(
  "catalogue/LoadMoreTracks",
  {
    args: {
      q: Schema.optional(Schema.String),
      sort: Schema.String,
      tagId: Schema.optional(Schema.String),
      offset: Schema.Number,
    },
  },
  ({ q, sort, tagId, offset }) =>
    Effect.promise(() => api.library.tracks({ q, sort, tagId, limit: 50, offset })).pipe(
      Effect.match({
        onSuccess: (page) =>
          LibraryPageMessage.SucceededLoadMore({ items: page.items, total: page.total }),
        onFailure: (error) => LibraryPageMessage.FailedLoadMore({ message: crashText(error) }),
      }),
    ),
);

export const PlayLibraryQueue = Command.make(
  "catalogue/PlayLibraryQueue",
  { args: { tracks: Schema.Array(Schema.Unknown), start: Schema.Number } },
  ({ tracks, start }) =>
    Effect.sync(() => {
      playQueue(
        Schema.decodeUnknownSync(Schema.Array(trackSchema))(tracks) as ReadonlyArray<ApiTrack>,
        start,
      );
      return LibraryPageMessage.StartedPlayback();
    }),
);

export const LibraryPageModel = Schema.Struct({
  query: Schema.String,
  sort: SortOption,
  tagId: Schema.String,
  selected: Schema.Number,
  extra: Schema.Array(trackSchema),
  total: Schema.Number,
  loadingMore: Schema.Boolean,
  message: Schema.String,
  tagPanelTrackId: Schema.String,
  focusSearch: Schema.Boolean,
  view: Schema.Literals(["loading", "ready", "signed-out", "error"]),
});

type FirstPage = AsyncResult.AsyncResult<
  { readonly items: ReadonlyArray<unknown>; readonly total: number },
  never
>;

const loadedTracks = (
  model: { readonly extra: ReadonlyArray<Track> },
  firstPage: FirstPage,
): ReadonlyArray<Track> =>
  AsyncResult.isSuccess(firstPage)
    ? [
        ...(Schema.decodeUnknownSync(Schema.Array(trackSchema))(
          firstPage.value.items,
        ) as ReadonlyArray<Track>),
        ...model.extra,
      ]
    : model.extra;

export const FocusLibrarySearch = Mount.make(
  "FocusLibrarySearch",
  { args: { query: Schema.String } },
  (node: HTMLInputElement, { query }) =>
    Effect.sync(() => {
      node.focus();
      node.setSelectionRange(query.length, query.length);
      return LibraryPageMessage.CompletedFocusLibrarySearch();
    }),
);

const sortValue = (value: string, fallback: typeof SortOption.Type): typeof SortOption.Type =>
  SortOptionGuard(value) ? value : fallback;

const playerBar = <Msg>(h: Html.H<Msg>) =>
  h.p(
    h.a
      .attr("href", "/queue")
      .class("link")
      .children(`${translate("nav.queue")} (${player.queue().length})`),
  );

export const LibraryPageProps = Schema.Struct({
  q: Schema.optional(Schema.String),
  sort: Schema.optional(Schema.String),
  tagId: Schema.optional(Schema.String),
});

export const LibraryPageNoDeps = Html.component({
  name: "LibraryPage",
  restore: false,
  props: LibraryPageProps,
  model: LibraryPageModel,
  message: LibraryPageMessage,
  queries: {
    version: { query: GetVersion, args: () => ({}) },
    tags: { query: ListTags, args: () => ({}) },
    firstPage: {
      query: ListTracks,
      debounce: "180 millis",
      args: ({ model }) => ({
        q: model.query.trim().length > 0 ? model.query.trim() : undefined,
        sort: model.sort,
        tagId: model.tagId.length > 0 ? model.tagId : undefined,
        limit: 50,
        offset: 0,
      }),
    },
  },
}).make({
  init: ($) => ({
    query: $.props.q ?? "",
    sort: sortValue($.props.sort ?? "-addedAt", "-addedAt"),
    tagId: $.props.tagId ?? "",
    selected: -1,
    extra: [],
    total: 0,
    loadingMore: false,
    message: "",
    tagPanelTrackId: "",
    focusSearch: false,
    view: "loading" as const,
  }),
  update: {
    SucceededLoadMore: ($, { items, total }) =>
      $.evolve({
        extra: [
          ...$.model.extra,
          ...(Schema.decodeUnknownSync(Schema.Array(trackSchema))(items) as ReadonlyArray<Track>),
        ],
        total,
        loadingMore: false,
      }),
    StartedPlayback: ($) => $.model,
    FailedLoadMore: ($, { message }) => $.evolve({ message, loadingMore: false }),
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    SelectedSort: ($, { sort }) => $.evolve({ sort }),
    SelectedTagFilter: ($, { tagId }) => $.evolve({ tagId }),
    ClickedPlay: ($, { index }) => {
      const tracks = loadedTracks($.model, $.queries.firstPage);
      return $.evolve({ selected: index }).run(PlayLibraryQueue.make({ tracks, start: index }));
    },
    ClickedTrackTags: ($, { trackId }) => $.evolve({ tagPanelTrackId: trackId }),
    ClickedLoadMore: ($) => {
      const loaded = loadedTracks($.model, $.queries.firstPage);
      if ($.model.loadingMore || loaded.length >= $.model.total) return $.model;
      const q = $.model.query.trim().length > 0 ? $.model.query.trim() : undefined;
      const tagId = $.model.tagId.length > 0 ? $.model.tagId : undefined;
      return $.evolve({ loadingMore: true }).run(
        LoadMoreTracks.make({ q, sort: $.model.sort, tagId, offset: loaded.length }),
      );
    },
    PressedFocusSearch: ($) => $.evolve({ focusSearch: true }),
    CompletedFocusLibrarySearch: ($) => $.evolve({ focusSearch: false }),
    PressedNext: ($) =>
      $.evolve({
        selected: Math.min(
          Math.max(0, loadedTracks($.model, $.queries.firstPage).length - 1),
          $.model.selected + 1,
        ),
      }),
    PressedPrevious: ($) => $.evolve({ selected: Math.max(0, $.model.selected - 1) }),
    PressedPlaySelected: ($) => {
      if ($.model.selected < 0) return $.model;
      const tracks = loadedTracks($.model, $.queries.firstPage);
      return $.run(PlayLibraryQueue.make({ tracks, start: $.model.selected }));
    },

    FailedSession: ($) => $.evolve({ view: "signed-out" as const }),
  },
  subscriptions: () => [
    HtmlSubscription.onDocument(
      "keydown",
      ({ key, editable, alt, ctrl, meta, repeat }) => {
        if (editable || alt || ctrl || meta || repeat) return undefined;
        if (key === "/") return LibraryPageMessage.PressedFocusSearch();
        if (key === "j" || key === "ArrowDown") return LibraryPageMessage.PressedNext();
        if (key === "k" || key === "ArrowUp") return LibraryPageMessage.PressedPrevious();
        if (key === "Enter") return LibraryPageMessage.PressedPlaySelected();
        return undefined;
      },
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const firstPage = h.queries.firstPage;
    const phase: LibraryPhase = AsyncResult.isFailure(firstPage)
      ? signedOut(firstPage.cause)
        ? "signed-out"
        : "error"
      : AsyncResult.isSuccess(firstPage)
        ? "ready"
        : "loading";
    const message = AsyncResult.isFailure(firstPage) ? crashText(firstPage.cause) : model.message;
    const total =
      AsyncResult.isSuccess(firstPage) && model.extra.length === 0
        ? firstPage.value.total
        : model.total;
    const tracks =
      model.extra.length === 0 && AsyncResult.isSuccess(firstPage)
        ? (Schema.decodeUnknownSync(Schema.Array(trackSchema))(
            firstPage.value.items,
          ) as ReadonlyArray<Track>)
        : loadedTracks(model, firstPage);
    const tags = AsyncResult.isSuccess(h.queries.tags) ? h.queries.tags.value.items : [];
    const version = AsyncResult.isSuccess(h.queries.version)
      ? h.queries.version.value.version
      : "—";
    return h.section(
      h.h1(translate("nav.library")),
      h.p
        .class("sub")
        .children(
          "sonar ",
          h.span.class("mono").children(`v${version}`),
          ` · ${total} pistes · `,
          h.span.class("kbd").children("/"),
          " pour chercher",
        ),
      phase === "loading" && h.p.class("muted").children(translate("player.loading")),
      phase === "signed-out" &&
        h.div
          .class("panel")
          .children(
            h.p(`${translate("auth.signIn")} pour accéder à la bibliothèque.`),
            h.a
              .attr("href", "/login")
              .class("primary", "inline")
              .children(translate("auth.signIn")),
          ),
      phase === "error" &&
        h.p.class("error").children(translate("error.generic", { code: message })),
      phase === "ready" &&
        h.div.class("filters").children(
          (model.focusSearch
            ? h.input
                .attr("type", "search")
                .attr("placeholder", translate("search.placeholder"))
                .attr("aria-label", translate("nav.search"))
                .onMount(
                  FocusLibrarySearch({ query: model.query }).pipe(
                    Mount.map(() => LibraryPageMessage.CompletedFocusLibrarySearch()),
                  ),
                )
            : h.input
                .attr("type", "search")
                .attr("placeholder", translate("search.placeholder"))
                .attr("aria-label", translate("nav.search"))
          )
            .value(model.query)
            .on("input", ({ value }) => LibraryPageMessage.UpdatedQuery({ query: value })),
          h.select
            .attr("aria-label", "Tri")
            .value(model.sort)
            .on("change", ({ value }) =>
              LibraryPageMessage.SelectedSort({ sort: sortValue(value, model.sort) }),
            )
            .children(
              sorts.map((option) =>
                h.option
                  .attr("value", option.value)
                  .selected(option.value === model.sort)
                  .children(option.label),
              ),
            ),
          h.select
            .attr("aria-label", "Tag")
            .value(model.tagId)
            .on("change", ({ value }) => LibraryPageMessage.SelectedTagFilter({ tagId: value }))
            .children(
              h.option
                .attr("value", "")
                .selected(model.tagId === "")
                .children("Tous les tags"),
              tags.map((tag) =>
                h.option
                  .attr("value", tag.id)
                  .selected(tag.id === model.tagId)
                  .children(`${tag.facet} · ${tag.name}`),
              ),
            ),
        ),
      phase === "ready" && message.length > 0 && h.p.class("error").children(message),
      phase === "ready" &&
        tracks.length === 0 &&
        h.p.class("muted").children(translate("search.empty", { query: model.query })),
      phase === "ready" &&
        h.div.class("panel").children(
          tracks.map((item, position) =>
            h.div.class("row", position === model.selected && "selected").children(
              h.button
                .attr("type", "button")
                .class("play")
                .attr("aria-label", `${translate("player.play")} ${item.title}`)
                .on("click", LibraryPageMessage.ClickedPlay({ index: position }))
                .children("▶"),
              h.div
                .class("title")
                .children(
                  h.span(item.title),
                  h.small(`${describeArtists(item.artists)} — ${item.albumTitle}`),
                ),
              h.button
                .attr("type", "button")
                .class("link")
                .on("click", LibraryPageMessage.ClickedTrackTags({ trackId: item.id }))
                .children("Tags"),
              DownloadButton(h, { key: item.id, props: { track: item } }),
              h.span
                .class("chip")
                .attr("data-kind", "gen")
                .children(item.version ?? "—"),
              h.span.class("mono", "muted").children(secondsOf(item.durationMs)),
            ),
          ),
        ),
      phase === "ready" &&
        model.tagPanelTrackId.length > 0 &&
        h.div.class("panel", "tag-panel").children(
          h.h2("Tags de la piste"),
          TagEditor(h, {
            key: model.tagPanelTrackId,
            props: { target: { type: "track" as const, id: model.tagPanelTrackId } },
          }),
        ),
      phase === "ready" &&
        tracks.length < total &&
        h.p(
          h.button
            .attr("type", "button")
            .class("primary", "small")
            .disabled(model.loadingMore)
            .on("click", LibraryPageMessage.ClickedLoadMore())
            .children(
              model.loadingMore ? "Chargement…" : `Charger la suite (${tracks.length}/${total})`,
            ),
        ),
      phase === "ready" && playerBar(h),
    );
  },
});

const libraryLayer = Layer.mergeAll(GetVersion.layer, ListTags.layer, ListTracks.layer);

export const LibraryPage = LibraryPageNoDeps.pipe(Component.provide(libraryLayer));
