import { Command, Component, Mount, Query, Router, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import type { Track as ApiTrack } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import type { MessageKey } from "@sonar/i18n";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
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

export const trackPageSchema = Schema.Struct({
  items: Schema.Array(trackSchema),
  total: Schema.Number,
});

const tracksPageSize = 50;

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

const defaultSort = "-addedAt";

const sortValue = (value: string): typeof SortOption.Type =>
  Option.getOrElse(Schema.decodeUnknownOption(SortOption)(value), () => "-addedAt");

const TrackFilters = Schema.Struct({
  q: Schema.optional(Schema.String),
  sort: Schema.String,
  tagId: Schema.optional(Schema.String),
});

type TrackFilters = typeof TrackFilters.Type;

export class ListTracks extends Query.InfiniteService<ListTracks>()("catalogue/ListTracks", {
  args: {
    q: Schema.optional(Schema.String),
    sort: Schema.String,
    tagId: Schema.optional(Schema.String),
  },
  page: trackPageSchema,
  items: (page) => page.items,
  key: (item) => item.id,
  cursor: Schema.Number,
  next: (lastPage) =>
    lastPage.items.length === tracksPageSize ? Option.some(lastPage.total) : Option.none(),
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer((args, cursor) =>
    Effect.promise(() =>
      api.library.tracks({
        q: args.q,
        sort: args.sort,
        tagId: args.tagId,
        limit: tracksPageSize,
        offset: Option.getOrElse(cursor, () => 0),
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
  StartedPlayback: {},
});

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
  selected: Schema.Number,
  message: Schema.String,
  tagPanelTrackId: Schema.String,
  focusSearch: Schema.Boolean,
});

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

const trimmed = (value: string | undefined): string | undefined =>
  value === undefined || value.trim().length === 0 ? undefined : value.trim();

const filtersOf = (props: typeof LibraryPageProps.Type): TrackFilters => ({
  q: trimmed(props.q),
  sort: sortValue(props.sort ?? defaultSort),
  tagId: trimmed(props.tagId),
});

const searchOf = (filters: TrackFilters) => ({
  q: filters.q,
  sort: filters.sort === defaultSort ? undefined : filters.sort,
  tagId: filters.tagId,
});

const patchFilters = (
  props: typeof LibraryPageProps.Type,
  patch: {
    readonly q?: string | undefined;
    readonly sort?: string | undefined;
    readonly tagId?: string | undefined;
  },
  history: "push" | "replace",
) =>
  Router.patchSearch(
    AppRoute,
    AppRoute.Library({ search: { ...searchOf(filtersOf(props)), ...patch } }),
    patch,
    { history },
  ).pipe(Command.asNoop);

export const LibraryPageNoDeps = Html.component({
  name: "LibraryPage",
  restore: false,
  props: LibraryPageProps,
  model: LibraryPageModel,
  message: LibraryPageMessage,
  queries: {
    version: { query: GetVersion, args: () => ({}) },
    tags: { query: ListTags, args: () => ({}) },
    tracks: {
      query: ListTracks,
      debounce: "180 millis",
      args: ({ model, props }) => ({ ...filtersOf(props), q: trimmed(model.query) }),
    },
  },
}).make({
  init: ({ props }) => ({
    query: trimmed(props.q) ?? "",
    selected: -1,
    message: "",
    tagPanelTrackId: "",
    focusSearch: false,
  }),
  update: {
    UpdatedQuery: ($, { query }) =>
      $.evolve({ query }).run(patchFilters($.props, { q: trimmed(query) }, "replace")),
    SelectedSort: ($, { sort }) => $.run(patchFilters($.props, { sort }, "push")),
    SelectedTagFilter: ($, { tagId }) =>
      $.run(patchFilters($.props, { tagId: trimmed(tagId) }, "push")),
    ClickedPlay: ($, { index }) => {
      const tracks = loadedTracks($.queries.tracks);
      return $.evolve({ selected: index }).run(PlayLibraryQueue.make({ tracks, start: index }));
    },
    ClickedTrackTags: ($, { trackId }) => $.evolve({ tagPanelTrackId: trackId }),
    ClickedLoadMore: ($) =>
      moreTag($.queries.tracks) === "Available" ? $.loadMore("tracks") : $.reset("tracks"),
    PressedFocusSearch: ($) => $.evolve({ focusSearch: true }),
    CompletedFocusLibrarySearch: ($) => $.evolve({ focusSearch: false }),
    PressedNext: ($) =>
      $.evolve({
        selected: Math.min(
          Math.max(0, loadedTracks($.queries.tracks).length - 1),
          $.model.selected + 1,
        ),
      }),
    PressedPrevious: ($) => $.evolve({ selected: Math.max(0, $.model.selected - 1) }),
    PressedPlaySelected: ($) => {
      if ($.model.selected < 0) return $.model;
      return $.run(
        PlayLibraryQueue.make({ tracks: loadedTracks($.queries.tracks), start: $.model.selected }),
      );
    },
    StartedPlayback: ($) => $.model,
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
    const filters = filtersOf(h.props);
    const tracksResult = h.queries.tracks;
    const phase = AsyncResult.isFailure(tracksResult)
      ? signedOut(tracksResult.cause)
        ? "signed-out"
        : "error"
      : AsyncResult.isSuccess(tracksResult)
        ? "ready"
        : "loading";
    const failure = AsyncResult.isFailure(tracksResult) ? crashText(tracksResult.cause) : "";
    const message = model.message.length > 0 ? model.message : failure;
    const tracks = loadedTracks(tracksResult);
    const total = totalOf(tracksResult);
    const more = moreTag(tracksResult);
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
              .class("btn btn-primary inline")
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
            .value(filters.sort)
            .on("change", ({ value }) =>
              LibraryPageMessage.SelectedSort({ sort: sortValue(value) }),
            )
            .children(
              sorts.map((option) =>
                h.option
                  .attr("value", option.value)
                  .selected(option.value === sortValue(filters.sort))
                  .children(option.label),
              ),
            ),
          h.select
            .attr("aria-label", "Tag")
            .value(filters.tagId ?? "")
            .on("change", ({ value }) => LibraryPageMessage.SelectedTagFilter({ tagId: value }))
            .children(
              h.option
                .attr("value", "")
                .selected(filters.tagId === undefined)
                .children("Tous les tags"),
              tags.map((tag) =>
                h.option
                  .attr("value", tag.id)
                  .selected(tag.id === filters.tagId)
                  .children(`${tag.facet} · ${tag.name}`),
              ),
            ),
        ),
      phase === "ready" && message.length > 0 && h.p.class("error").children(message),
      phase === "ready" &&
        tracks.length === 0 &&
        h.p.class("muted").children(translate("search.empty", { query: filters.q ?? "" })),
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
            .class("btn btn-primary btn-sm")
            .disabled(more === "Loading")
            .on("click", LibraryPageMessage.ClickedLoadMore())
            .children(
              more === "Loading" ? "Chargement…" : `Charger la suite (${tracks.length}/${total})`,
            ),
        ),
      phase === "ready" && playerBar(h),
    );
  },
});

type TracksResult = AsyncResult.AsyncResult<Component.InfiniteData<typeof ListTracks>, never>;

const loadedTracks = (result: TracksResult): ReadonlyArray<Track> =>
  AsyncResult.isSuccess(result) ? result.value.items : [];

const totalOf = (result: TracksResult): number =>
  AsyncResult.isSuccess(result) ? (result.value.pages[0]?.total ?? 0) : 0;

const moreTag = (result: TracksResult): "End" | "Available" | "Loading" | "Failed" =>
  AsyncResult.isSuccess(result) ? result.value.more._tag : "End";

const libraryLayer = Layer.mergeAll(GetVersion.layer, ListTags.layer, ListTracks.layer);

export const LibraryPage = LibraryPageNoDeps.pipe(Component.provide(libraryLayer));
