import type { MessageKey } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, Show } from "sigil/render";
import { Route, Router } from "sigil/router";
import { computed } from "sigil/signal";
import {
  albumsRoute,
  artistsRoute,
  libraryRoute,
  pluginRoute,
  queryRoute,
  searchRoute,
  tagsRoute,
} from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { formatDuration } from "../lib/format.ts";
import { playQueue } from "../lib/player.ts";
import { splitSearchQuery } from "../lib/search-filters.ts";
import { showToast, type ToastTone } from "../lib/toast.ts";
import { AlbumTile, albumHref, ArtistTile, artistHref } from "./album-tile.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { type ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import { isOwnerOnlyFailure } from "./releases.ts";
import { SearchFiltersBar, type SearchScope } from "./search-filters-bar.ts";
import { TrackList } from "./track-list.ts";
import { RemoteSearchResponse, SearchProviderName, SearchResponse } from "./schemas.ts";
import { callStreamripDecoded, DownloadResponseSchema } from "./streamrip-api.ts";
import { t } from "../lib/locale.ts";

const LOCAL_LIMIT = 12;
const TRACK_LIMIT = 8;
const REMOTE_LIMIT = 10;

type Provider = typeof SearchProviderName.Type;
type LocalResults = typeof SearchResponse.Type;
type RemoteResults = typeof RemoteSearchResponse.Type;
type LocalTrack = LocalResults["tracks"]["items"][number];
type RemoteTrack = RemoteResults["tracks"][number];
type RemoteAlbum = RemoteResults["albums"][number];
type RemoteArtist = RemoteResults["artists"][number];
type Acquisition = NonNullable<RemoteTrack["acquisition"]>;
type AcquireOutcome =
  | {
      readonly kind:
        | "sent"
        | "duplicate"
        | "failed"
        | "ownerOnly"
        | "notConfigured"
        | "lidarrUnavailable";
    }
  | { readonly kind: "streamripFailed"; readonly reason: string };

const providers: ReadonlyArray<Provider> = ["deezer", "musicbrainz", "discogs"];
const scopeValues: ReadonlyArray<SearchScope> = ["all", "track", "album", "artist", "tag"];

const searchKeys = Route.keys<{ local: string; remote: string }>();

const providerKeys: Readonly<Record<Provider, MessageKey>> = {
  deezer: "search.provider.deezer",
  musicbrainz: "search.provider.musicbrainz",
  discogs: "search.provider.discogs",
};

const topKindKeys: Readonly<Record<NonNullable<LocalResults["topResult"]>["type"], MessageKey>> = {
  track: "search.kind.track",
  album: "search.kind.album",
  artist: "search.kind.artist",
  tag: "search.kind.tag",
};

const styles = {
  section: css.class({ display: "flex", flexDirection: "column", gap: "3" }),
  sectionHead: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    paddingBlock: "2",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  title: css.class({ display: "flex", flexDirection: "column", minWidth: "0", flex: "1" }),
  cover: css.class({
    width: "40px",
    height: "40px",
    borderRadius: "sm",
    objectFit: "cover",
    flexShrink: "0",
  }),
  duration: css.class({ fontFamily: "mono", fontSize: "xs", color: "fgMuted" }),
  tabs: css.class({ display: "flex", gap: "2" }),
  tags: css.class({ display: "flex", flexWrap: "wrap", gap: "2" }),
  top: css.class({ display: "flex", alignItems: "center", gap: "3" }),
};

const LocalSearchQuery = Query.make({
  name: "search/Local",
  arg: Schema.Struct({ q: Schema.String }),
  lookup: ({ q }) =>
    fetchFailure(() => api.library.search({ q, limit: LOCAL_LIMIT })).pipe(
      Effect.flatMap(decodeInto(SearchResponse)),
    ),
  keys: ({ q }) => [searchKeys("local", q)],
  staleTime: 30_000,
});

const RemoteSearchQuery = Query.make({
  name: "search/Remote",
  arg: Schema.Struct({ q: Schema.String, provider: SearchProviderName }),
  lookup: ({ q, provider }) =>
    q.length === 0
      ? Effect.succeed<RemoteResults>({
          query: "",
          provider,
          tracks: [],
          albums: [],
          artists: [],
        })
      : fetchFailure(() => api.library.searchRemote({ q, provider, limit: REMOTE_LIMIT })).pipe(
          Effect.flatMap(decodeInto(RemoteSearchResponse)),
        ),
  keys: ({ q, provider }) => [searchKeys("remote", `${provider}:${q}`)],
  staleTime: 600_000,
});

const tabMachine = valueMachine({
  name: "search-tabs",
  schema: Schema.Struct({
    provider: SearchProviderName,
    scope: Schema.Literals(["all", "track", "album", "artist", "tag"]),
  }),
  initial: { provider: "deezer", scope: "all" },
  events: {
    Selected: { provider: SearchProviderName },
    SelectedScope: { scope: Schema.Literals(["all", "track", "album", "artist", "tag"]) },
  },
  on: {
    Selected: (state, { provider }) => ({ ...state, provider }),
    SelectedScope: (state, { scope }) => ({ ...state, scope }),
  },
});

const AcquireState = State({
  Idle: {},
  Acquiring: {
    key: Schema.String,
    via: Schema.Literals(["streamrip", "lidarr"]),
    reference: Schema.String,
  },
});

const AcquireEvent = Event({
  Acquire: {
    key: Schema.String,
    via: Schema.Literals(["streamrip", "lidarr"]),
    reference: Schema.String,
  },
  $Done: {},
});

const DeezerCredentials = Schema.Struct({
  config: Schema.Struct({ deezer: Schema.NullOr(Schema.Struct({ arl: Schema.String })) }),
});

const deezerConfigured = callStreamripDecoded({ schema: DeezerCredentials, action: "config" }).pipe(
  Effect.map((response) => (response.config.deezer?.arl ?? "").length > 0),
  Effect.catch((failure: ApiFailure) =>
    failure.code === "plugin_not_found" ? Effect.succeed(false) : Effect.fail(failure),
  ),
);

const downloadThroughStreamrip = (reference: string) =>
  callStreamripDecoded({
    schema: DownloadResponseSchema,
    action: "download",
    input: { urls: [reference] },
  }).pipe(
    Effect.map((decoded): AcquireOutcome => {
      const outcomes = "results" in decoded ? decoded.results : [decoded];
      const failed = outcomes.find((outcome) => outcome.status === "failed");
      if (failed === undefined) return { kind: "sent" };
      return failed.error === null
        ? { kind: "failed" }
        : { kind: "streamripFailed", reason: failed.error };
    }),
  );

const acquireThroughStreamrip = (reference: string) =>
  deezerConfigured.pipe(
    Effect.flatMap((configured) =>
      configured
        ? downloadThroughStreamrip(reference)
        : Effect.succeed<AcquireOutcome>({ kind: "notConfigured" }),
    ),
  );

const acquireThroughLidarr = (reference: string) =>
  fetchFailure(() => api.acquisition.create({ provider: "lidarr", providerId: reference })).pipe(
    Effect.map((outcome): AcquireOutcome => {
      if (!("errorCode" in outcome)) return { kind: "sent" };
      return { kind: outcome.errorCode === "duplicate" ? "duplicate" : "failed" };
    }),
  );

const outcomeToasts: Readonly<
  Record<
    Exclude<AcquireOutcome["kind"], "streamripFailed" | "notConfigured">,
    { readonly message: MessageKey; readonly tone: ToastTone }
  >
> = {
  sent: { message: "search.remote.sent", tone: "success" },
  duplicate: { message: "search.remote.duplicate", tone: "neutral" },
  failed: { message: "search.remote.failed", tone: "danger" },
  lidarrUnavailable: { message: "search.remote.lidarrUnavailable", tone: "danger" },
  ownerOnly: { message: "search.remote.ownerOnly", tone: "danger" },
};

const showOutcome = Effect.fn("SearchPage.showOutcome")(function* (outcome: AcquireOutcome) {
  if (outcome.kind === "notConfigured") {
    const router = yield* Router;
    yield* router.navigate(pluginRoute, { params: { pluginId: "streamrip" } }).pipe(Effect.ignore);
    return yield* showToast({ message: t("search.remote.deezerNotConfigured"), tone: "neutral" });
  }
  if (outcome.kind !== "streamripFailed") {
    const toast = outcomeToasts[outcome.kind];
    return yield* showToast({ message: t(toast.message), tone: toast.tone });
  }
  const router = yield* Router;
  return yield* showToast({
    message: t("search.remote.streamripFailed", { reason: outcome.reason }),
    tone: "danger",
    action: {
      label: t("search.remote.configureStreamrip"),
      onAction: router
        .navigate(pluginRoute, { params: { pluginId: "streamrip" } })
        .pipe(Effect.ignore),
    },
  });
});

const acquireMachine = Machine.make({
  name: "search-acquire",
  state: AcquireState,
  event: AcquireEvent,
  initial: AcquireState.Idle,
})
  .on(AcquireState.Idle, AcquireEvent.Acquire, ({ event }) =>
    AcquireState.Acquiring({ key: event.key, via: event.via, reference: event.reference }),
  )
  .on(AcquireState.Acquiring, AcquireEvent.$Done, () => AcquireState.Idle)
  .task(AcquireState.Acquiring, ({ state }) =>
    (state.via === "streamrip"
      ? acquireThroughStreamrip(state.reference)
      : acquireThroughLidarr(state.reference)
    ).pipe(
      Effect.catch((failure: ApiFailure) =>
        Effect.succeed<AcquireOutcome>({
          kind: isOwnerOnlyFailure(failure)
            ? "ownerOnly"
            : state.via === "lidarr" && failure.code === "provider_unavailable"
              ? "lidarrUnavailable"
              : "failed",
        }),
      ),
      Effect.flatMap(showOutcome),
      Effect.as(AcquireEvent.$Done),
    ),
  );

const failureOf = <Value>(
  result: AsyncResult.AsyncResult<Value, ApiFailure>,
): ApiFailure | undefined =>
  AsyncResult.isFailure(result) ? Option.getOrUndefined(AsyncResult.error(result)) : undefined;

const successOf = <Value>(result: AsyncResult.AsyncResult<Value, ApiFailure>): Value | null =>
  AsyncResult.isSuccess(result) ? result.value : null;

const joinParts = (parts: ReadonlyArray<string | number | null>): string =>
  parts
    .filter((part) => part !== null && String(part).trim().length > 0)
    .map(String)
    .join(" — ");

const playTrack = (track: LocalTrack) => playQueue({ tracks: [track], start: 0 });

const SectionHead = (options: { readonly title: string; readonly href: string }) =>
  h.div(
    { class: `section-head ${styles.sectionHead}` },
    h.h2({ class: ui.sectionTitle }, options.title),
    h.a({ class: ui.link, href: options.href }, t("search.seeAll")),
  );

const pickTopResult = (results: LocalResults) => {
  const top = results.topResult;
  if (top === null) return null;
  const link = (href: string, label: string) => h.a({ class: ui.link, href }, label);
  switch (top.type) {
    case "track": {
      const track = results.tracks.items.find((item) => item.id === top.id);
      if (track === undefined) return null;
      return {
        type: top.type,
        body: h.button(
          {
            type: "button",
            class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
            "aria-label": t("search.play", { title: track.title }),
            onClick: () => playTrack(track),
          },
          track.title,
        ),
      };
    }
    case "album": {
      const album = results.albums.items.find((item) => item.id === top.id);
      if (album === undefined) return null;
      return { type: top.type, body: link(albumHref(album.id), album.title) };
    }
    case "artist": {
      const artist = results.artists.items.find((item) => item.id === top.id);
      if (artist === undefined) return null;
      return {
        type: top.type,
        body: link(artistHref(artist.id), artist.name),
      };
    }
    case "tag": {
      const tag = results.tags.items.find((item) => item.id === top.id);
      if (tag === undefined) return null;
      return {
        type: top.type,
        body: link(libraryRoute.href({ search: { tagId: tag.id } }), tag.name),
      };
    }
  }
};

const TopResult = (results: LocalResults) => {
  const picked = pickTopResult(results);
  if (picked === null) return null;
  return h.section(
    { class: `top-result ${styles.section}`, "aria-label": t("search.topResult") },
    h.h2({ class: ui.sectionTitle }, t("search.topResult")),
    h.div(
      { class: `panel ${ui.card} ${styles.top}` },
      h.span({ class: `chip ${ui.badge}` }, t(topKindKeys[picked.type])),
      picked.body,
    ),
  );
};
const LocalResultsView = (options: {
  readonly q: string;
  readonly results: LocalResults;
  readonly scope: SearchScope;
}) => {
  const results = options.results;
  const split = splitSearchQuery(options.q);
  const hasFilters = split.filters.length > 0;
  const search = { q: hasFilters ? split.text : options.q };
  const tracksHref = hasFilters
    ? queryRoute.href({ search: { query: split.queryExpr } })
    : libraryRoute.href({ search });
  const showTracks = options.scope === "all" || options.scope === "track";
  const showAlbums = options.scope === "all" || options.scope === "album";
  const showArtists = options.scope === "all" || options.scope === "artist";
  const showTags = options.scope === "all" || options.scope === "tag";
  const tracks = showTracks ? results.tracks.items.slice(0, TRACK_LIMIT) : [];
  const albums = showAlbums ? results.albums.items : [];
  const artists = showArtists ? results.artists.items : [];
  const tags = showTags ? results.tags.items : [];
  const empty =
    tracks.length === 0 && albums.length === 0 && artists.length === 0 && tags.length === 0;
  if (empty) return EmptyState({ text: t("search.empty", { query: options.q }) });
  return h.div(
    { class: styles.section },
    options.scope === "all" ? TopResult(results) : null,
    tracks.length === 0
      ? null
      : h.section(
          { class: styles.section },
          SectionHead({ title: t("search.tracks"), href: tracksHref }),
          TrackList({ tracks, label: t("search.tracks"), showAlbum: true }),
        ),
    albums.length === 0
      ? null
      : h.section(
          { class: styles.section },
          SectionHead({ title: t("search.albums"), href: albumsRoute.href({ search }) }),
          h.div(
            { class: `grid album-grid ${ui.grid} ${ui.tileGrid}` },
            ...albums.map((album) => AlbumTile({ album })),
          ),
        ),
    artists.length === 0
      ? null
      : h.section(
          { class: styles.section },
          SectionHead({ title: t("search.artists"), href: artistsRoute.href({ search }) }),
          h.div(
            { class: `grid ${ui.grid} ${ui.tileGrid}` },
            ...artists.map((artist) => ArtistTile({ artist })),
          ),
        ),
    tags.length === 0
      ? null
      : h.section(
          { class: styles.section },
          SectionHead({ title: t("search.tags"), href: tagsRoute.href({ search }) }),
          h.div(
            { class: styles.tags },
            ...tags.map((tag) =>
              h.a(
                {
                  class: `chip ${ui.badge}`,
                  href: libraryRoute.href({ search: { tagId: tag.id } }),
                },
                tag.name,
              ),
            ),
          ),
        ),
  );
};

interface RemoteRowData {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string;
  readonly imageUrl: string | null;
  readonly url: string;
  readonly duration: string | null;
  readonly ownedHref: string | null;
  readonly acquisition: Acquisition | null;
  readonly lookupQuery: string | null;
}

const trackRow = (track: RemoteTrack): RemoteRowData => ({
  key: `track:${track.providerId}`,
  title: track.title,
  subtitle: joinParts([track.artists.join(" · "), track.album]),
  imageUrl: track.coverUrl,
  url: track.url,
  duration: track.durationMs === null ? null : formatDuration(track.durationMs / 1000),
  ownedHref: track.ownedId === null ? null : libraryRoute.href({ search: { q: track.title } }),
  acquisition: track.acquisition,
  lookupQuery: null,
});

const albumRow = (album: RemoteAlbum): RemoteRowData => ({
  key: `album:${album.providerId}`,
  title: album.title,
  subtitle: joinParts([album.artists.join(" · "), album.year, album.releaseType]),
  imageUrl: album.coverUrl,
  url: album.url,
  duration: null,
  ownedHref: album.ownedId === null ? null : albumHref(album.ownedId),
  acquisition: album.acquisition,
  lookupQuery:
    album.provider === "discogs"
      ? [...album.artists.slice(0, 1), album.title].join(" ").trim()
      : null,
});

const artistRow = (artist: RemoteArtist): RemoteRowData => ({
  key: `artist:${artist.providerId}`,
  title: artist.name,
  subtitle: artist.disambiguation ?? "",
  imageUrl: artist.imageUrl,
  url: artist.url,
  duration: null,
  ownedHref: artist.ownedId === null ? null : artistHref(artist.ownedId),
  acquisition: null,
  lookupQuery: artist.provider === "discogs" ? artist.name : null,
});

export const SearchPage = component((props: { readonly q?: string | undefined }) =>
  Effect.gen(function* () {
    const q = (props.q ?? "").trim();
    const split = splitSearchQuery(q);
    const tabs = yield* useMachine(tabMachine);
    const acquire = yield* useMachine(acquireMachine);
    const active = tabs.select(
      (state): Provider => providers.find((provider) => provider === state.provider) ?? "deezer",
    );
    const scope = tabs.select(
      (state): SearchScope => scopeValues.find((value) => value === state.scope) ?? "all",
    );
    const busyKey = acquire.select((state) => (state._tag === "Acquiring" ? state.key : ""));

    if (q.length === 0) {
      return h.section(
        { class: ui.page },
        PageHead({ title: t("search.title") }),
        SearchFiltersBar({ q: "" }),
        EmptyState({ text: t("search.prompt") }),
      );
    }

    const remoteText = split.text;
    const localQuery = yield* LocalSearchQuery.use(() => ({ q }));
    const remoteQuery = yield* RemoteSearchQuery.use(() => ({
      q: remoteText,
      provider: active(),
    }));
    const localError = computed(() => failureOf(localQuery()));
    const remoteError = computed(() => failureOf(remoteQuery()));

    const RemoteRow = (row: RemoteRowData) => {
      const acquisition = row.acquisition;
      const busyId = `${active()}:${row.key}`;
      return h.div(
        { class: `row remote-row ${styles.row}` },
        row.imageUrl === null ? null : h.img({ class: styles.cover, src: row.imageUrl, alt: "" }),
        h.div(
          { class: `title ${styles.title}` },
          h.a(
            {
              href: row.url,
              target: "_blank",
              rel: "noopener noreferrer",
              title: t("search.remote.open"),
            },
            row.title,
          ),
          row.subtitle.length > 0 ? h.small({ class: ui.muted }, row.subtitle) : null,
        ),
        row.duration === null ? null : h.span({ class: styles.duration }, row.duration),
        row.ownedHref !== null
          ? h.a({ class: `chip ${ui.badge}`, href: row.ownedHref }, t("search.remote.owned"))
          : acquisition !== null
            ? h.button(
                {
                  type: "button",
                  class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                  "aria-label": t("search.remote.acquireLabel", { title: row.title }),
                  disabled: () => busyKey().length > 0,
                  onClick: () =>
                    acquire.send.Acquire({
                      key: busyId,
                      via: acquisition.via,
                      reference: acquisition.reference,
                    }),
                },
                () =>
                  busyKey() === busyId ? t("search.remote.acquiring") : t("search.remote.acquire"),
              )
            : row.lookupQuery !== null && row.lookupQuery.length > 0
              ? h.a(
                  {
                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                    href: searchRoute.href({ search: { q: row.lookupQuery } }),
                    onClick: () => tabs.send.Selected({ provider: "deezer" }),
                  },
                  t("search.remote.findOnDeezer"),
                )
              : null,
      );
    };

    const RemoteSection = (title: string, rows: ReadonlyArray<RemoteRowData>) =>
      rows.length === 0
        ? null
        : h.section(
            { class: styles.section },
            h.h3({ class: ui.sectionTitle }, title),
            h.div({ class: `panel ${ui.card}` }, ...rows.map(RemoteRow)),
          );

    const remoteBody = (results: RemoteResults) =>
      results.tracks.length === 0 && results.albums.length === 0 && results.artists.length === 0
        ? EmptyState({ text: t("search.remote.empty") })
        : h.div(
            { class: styles.section },
            RemoteSection(t("search.tracks"), results.tracks.map(trackRow)),
            RemoteSection(t("search.albums"), results.albums.map(albumRow)),
            RemoteSection(t("search.artists"), results.artists.map(artistRow)),
          );

    const selectAt = (offset: number, from: HTMLElement) => {
      const index = providers.indexOf(active());
      const next = providers[(index + offset + providers.length) % providers.length];
      if (next === undefined) return;
      tabs.send.Selected({ provider: next });
      from.parentElement?.querySelector<HTMLElement>(`[data-provider="${next}"]`)?.focus();
    };

    const tabList = h.div(
      { class: `tablist ${styles.tabs}`, role: "tablist", "aria-label": t("search.elsewhere") },
      ...providers.map((provider) =>
        h.button(
          {
            type: "button",
            role: "tab",
            id: `search-tab-${provider}`,
            "data-provider": provider,
            "aria-controls": "search-remote-panel",
            "aria-selected": () => (active() === provider ? "true" : "false"),
            tabindex: () => (active() === provider ? "0" : "-1"),
            class: () =>
              active() === provider
                ? `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`
                : `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
            onClick: () => tabs.send.Selected({ provider }),
            onKeyDown: (event: KeyboardEvent) => {
              const target = event.currentTarget;
              if (!(target instanceof HTMLElement)) return;
              if (event.key === "ArrowRight") {
                event.preventDefault();
                selectAt(1, target);
              }
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                selectAt(-1, target);
              }
            },
          },
          t(providerKeys[provider]),
        ),
      ),
    );

    return h.section(
      { class: ui.page },
      PageHead({ title: t("search.title"), meta: t("search.resultsFor", { query: q }) }),
      SearchFiltersBar({
        q,
        scope,
        onScope: (next) => tabs.send.SelectedScope({ scope: next }),
      }),
      Show({
        when: () => localError() !== undefined,
        children: () => LoadError({ message: t("error.loadFailed") }),
        fallback: Show({
          when: () => successOf(localQuery()),
          fallback: SkeletonRows(6),
          children: (results) => () => LocalResultsView({ q, results: results(), scope: scope() }),
        }),
      }),
      remoteText.length === 0
        ? null
        : h.section(
            { class: `search-elsewhere ${styles.section}` },
            h.h2({ class: ui.sectionTitle }, t("search.elsewhere")),
            tabList,
            h.div(
              {
                id: "search-remote-panel",
                role: "tabpanel",
                "aria-labelledby": () => `search-tab-${active()}`,
              },
              Show({
                when: () => remoteError() !== undefined,
                children: () =>
                  EmptyState({
                    text:
                      remoteError()?.code === "provider_disabled"
                        ? t("search.remote.disabled")
                        : t("search.remote.unavailable"),
                  }),
                fallback: Show({
                  when: () => {
                    const current = remoteQuery();
                    return current.waiting ? null : successOf(current);
                  },
                  fallback: SkeletonRows(4),
                  children: (results) => remoteBody(results()),
                }),
              }),
            ),
          ),
    );
  }),
);
