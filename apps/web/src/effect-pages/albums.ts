import { Effect, FiberSet, Option, Schema } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { component, For, Show } from "sigil/render";
import { Router } from "sigil/router";
import { type Accessor, computed, onCleanup, untrack, watch } from "sigil/signal";
import { albumRoute, albumsRoute, discoverRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel } from "../lib/format.ts";
import { hasInteractiveFocus, hasOpenDialog } from "../lib/shortcuts.ts";
import { createTextMatcher } from "../lib/text-filter.ts";
import { Toasts, showToast } from "../lib/toast.ts";
import { AlbumTile } from "./album-tile.ts";
import {
  EmptyState,
  LinkButton,
  LoadError,
  LoadMoreButton,
  PageHead,
  SkeletonTiles,
  ui,
} from "./page-kit.ts";
import { playAlbum } from "./play-album.ts";
import { ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import { Album as AlbumSchema } from "./schemas.ts";
import { currentLocale, t } from "../lib/locale.ts";

type Album = typeof AlbumSchema.Type;

const AlbumPage = Schema.Struct({ items: Schema.Array(AlbumSchema), total: Schema.Number });
const AlbumSort = Schema.Literals(["title", "artist", "yearDesc", "tracksDesc"]);
type AlbumSort = typeof AlbumSort.Type;

const albumsPageSize = 60;

const styles = {
  toolbar: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    flexWrap: "wrap",
  }),
};

const parseAlbumSort = (raw: string): AlbumSort => {
  if (raw === "artist" || raw === "yearDesc" || raw === "tracksDesc") return raw;
  return "title";
};

const fetchAlbumPage = (input: { readonly offset: number; readonly favorite: boolean }) =>
  fetchFailure(() =>
    api.library.albums({
      limit: albumsPageSize,
      offset: input.offset,
      sort: "title",
      favorite: input.favorite,
    }),
  ).pipe(Effect.flatMap((page) => decodeInto(AlbumPage)({ items: page.items, total: page.total })));

const AlbumsDataState = State({
  Loading: { favorite: Schema.Boolean },
  Failed: { favorite: Schema.Boolean, error: ApiFailure },
  Ready: {
    favorite: Schema.Boolean,
    items: Schema.Array(AlbumSchema),
    total: Schema.Number,
  },
  LoadingMore: {
    favorite: Schema.Boolean,
    items: Schema.Array(AlbumSchema),
    total: Schema.Number,
  },
});

const AlbumsDataEvent = Event({
  Retry: {},
  Reload: { favorite: Schema.Boolean },
  LoadMore: {},
  $Loaded: { items: Schema.Array(AlbumSchema), total: Schema.Number },
  $Failed: { error: ApiFailure },
  $LoadedMore: { items: Schema.Array(AlbumSchema), total: Schema.Number },
  $FailedMore: {},
});

const appendUniqueAlbums = (
  existing: ReadonlyArray<Album>,
  incoming: ReadonlyArray<Album>,
): ReadonlyArray<Album> => {
  const seen = new Set(existing.map((album) => album.id));
  const merged = [...existing];
  for (const album of incoming) {
    if (!seen.has(album.id)) {
      seen.add(album.id);
      merged.push(album);
    }
  }
  return merged;
};

const albumsDataMachine = (favorite: boolean) =>
  Machine.make({
    name: "albums-data",
    state: AlbumsDataState,
    event: AlbumsDataEvent,
    initial: () => AlbumsDataState.Loading({ favorite }),
  })
    .reenter(AlbumsDataState.Loading, AlbumsDataEvent.Reload, ({ event }) =>
      AlbumsDataState.Loading({ favorite: event.favorite }),
    )
    .onAny(AlbumsDataEvent.Reload, ({ event }) =>
      AlbumsDataState.Loading({ favorite: event.favorite }),
    )
    .on(AlbumsDataState.Loading, AlbumsDataEvent.$Loaded, ({ state, event }) =>
      AlbumsDataState.Ready({ favorite: state.favorite, items: event.items, total: event.total }),
    )
    .on(AlbumsDataState.Loading, AlbumsDataEvent.$Failed, ({ state, event }) =>
      AlbumsDataState.Failed({ favorite: state.favorite, error: event.error }),
    )
    .on(AlbumsDataState.Failed, AlbumsDataEvent.Retry, ({ state }) =>
      AlbumsDataState.Loading({ favorite: state.favorite }),
    )
    .on(AlbumsDataState.Ready, AlbumsDataEvent.LoadMore, ({ state }) =>
      state.items.length < state.total ? AlbumsDataState.LoadingMore(state) : state,
    )
    .on(AlbumsDataState.LoadingMore, AlbumsDataEvent.$LoadedMore, ({ state, event }) =>
      AlbumsDataState.Ready({
        favorite: state.favorite,
        items: appendUniqueAlbums(state.items, event.items),
        total: event.total,
      }),
    )
    .on(AlbumsDataState.LoadingMore, AlbumsDataEvent.$FailedMore, ({ state }) =>
      AlbumsDataState.Ready(state),
    )
    .task(AlbumsDataState.Loading, ({ state }) =>
      fetchAlbumPage({ offset: 0, favorite: state.favorite }).pipe(
        Effect.match({
          onSuccess: ({ items, total }) => AlbumsDataEvent.$Loaded({ items, total }),
          onFailure: (error) => AlbumsDataEvent.$Failed({ error }),
        }),
      ),
    )
    .task(AlbumsDataState.LoadingMore, ({ state }) =>
      fetchAlbumPage({ offset: state.items.length, favorite: state.favorite }).pipe(
        Effect.match({
          onSuccess: ({ items, total }) => AlbumsDataEvent.$LoadedMore({ items, total }),
          onFailure: () => AlbumsDataEvent.$FailedMore,
        }),
      ),
    );

const collator = new Intl.Collator(currentLocale(), { sensitivity: "base" });

const albumArtistText = (album: Album): string =>
  album.artists.map((artist) => artist.name).join(" ");

const visibleAlbumsOf = ({
  albums,
  filter,
  sort,
}: {
  readonly albums: ReadonlyArray<Album>;
  readonly filter: string;
  readonly sort: AlbumSort;
}): ReadonlyArray<Album> => {
  const matches = createTextMatcher(filter);
  const filtered =
    filter.trim().length === 0
      ? albums
      : albums.filter((album) =>
          matches(
            `${album.title} ${albumArtistText(album)} ${album.year === null ? "" : String(album.year)}`,
          ),
        );
  if (sort === "artist") {
    return filtered
      .map((album) => ({ album, artist: albumArtistText(album) }))
      .sort(
        (left, right) =>
          collator.compare(left.artist, right.artist) ||
          collator.compare(left.album.title, right.album.title),
      )
      .map((entry) => entry.album);
  }
  return [...filtered].sort((left, right) => {
    switch (sort) {
      case "yearDesc":
        return (right.year ?? -1) - (left.year ?? -1) || collator.compare(left.title, right.title);
      case "tracksDesc":
        return right.trackCount - left.trackCount || collator.compare(left.title, right.title);
      case "title":
        return collator.compare(left.title, right.title);
    }
  });
};

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

export const AlbumsPage = component(
  (props: {
    readonly search: Accessor<{
      readonly q?: string | undefined;
      readonly sort?: string | undefined;
      readonly favorite?: boolean | undefined;
    }>;
  }) =>
    Effect.gen(function* () {
      const initial = untrack(props.search);
      const routerOpt = yield* Effect.serviceOption(Router);
      const run = yield* FiberSet.makeRuntime<Toasts>();
      const data = yield* useMachine(albumsDataMachine(initial.favorite === true));

      const uiMachine = valueMachine({
        name: "albums-ui",
        schema: Schema.Struct({
          selected: Schema.Number,
          focusRequested: Schema.Boolean,
          filter: Schema.String,
          sort: AlbumSort,
        }),
        initial: {
          selected: -1,
          focusRequested: false,
          filter: initial.q ?? "",
          sort: parseAlbumSort(initial.sort ?? ""),
        },
        events: {
          UpdatedFilter: { filter: Schema.String },
          SelectedSort: { sort: AlbumSort },
          SelectIndex: { index: Schema.Number, focus: Schema.Boolean },
          ClearFocusRequest: {},
        },
        on: {
          UpdatedFilter: (state, { filter }) => ({
            ...state,
            filter,
            selected: -1,
            focusRequested: false,
          }),
          SelectedSort: (state, { sort }) => ({
            ...state,
            sort,
            selected: -1,
            focusRequested: false,
          }),
          SelectIndex: (state, { index, focus }) => ({
            ...state,
            selected: index,
            focusRequested: focus,
          }),
          ClearFocusRequest: (state) => ({ ...state, focusRequested: false }),
        },
      });

      const uiState = yield* useMachine(uiMachine);
      const filter = uiState.select((s) => s.filter);
      const sort = uiState.select((s) => s.sort);
      const selected = uiState.select((s) => s.selected);
      const focusRequested = uiState.select((s) => s.focusRequested);

      const albums = computed<ReadonlyArray<Album>>(() => {
        const s = data.state();
        return s._tag === "Ready" || s._tag === "LoadingMore" ? s.items : [];
      });
      const total = computed(() => {
        const s = data.state();
        return s._tag === "Ready" || s._tag === "LoadingMore" ? s.total : 0;
      });
      const favorite = data.select((state) => state.favorite);
      watch(() => {
        const requested = props.search().favorite === true;
        if (requested !== untrack(favorite)) data.send.Reload({ favorite: requested });
      });
      const loadingMore = () => data.matches("LoadingMore");

      const visible = computed(() =>
        visibleAlbumsOf({
          albums: albums(),
          filter: filter(),
          sort: sort(),
        }),
      );

      const patchSearch = (next: {
        readonly filter?: string;
        readonly sort?: AlbumSort;
        readonly favorite?: boolean;
      }) => {
        const {
          filter: nextFilter,
          sort: nextSort,
          favorite: nextFavorite,
        } = {
          filter: filter(),
          sort: sort(),
          favorite: favorite(),
          ...next,
        };
        if (Option.isNone(routerOpt)) return;
        const q = nextFilter.trim().length > 0 ? nextFilter : undefined;
        const sortParam = nextSort === "title" ? undefined : nextSort;
        void run(
          routerOpt.value.navigate(albumsRoute, {
            search: {
              ...(q !== undefined ? { q } : {}),
              ...(sortParam !== undefined ? { sort: sortParam } : {}),
              ...(nextFavorite ? { favorite: true } : {}),
            },
            replace: true,
          }),
        );
      };

      const onPlayAlbum = (albumId: string, title: string) => {
        void run(
          playAlbum(albumId).pipe(
            Effect.catch(() =>
              showToast({ message: t("albums.playFailed", { title }), tone: "danger" }),
            ),
          ),
        );
      };

      if (globalThis.document !== undefined) {
        const onKeyDown = (event: KeyboardEvent) => {
          if (
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.repeat ||
            isEditableTarget(event.target) ||
            hasOpenDialog()
          ) {
            return;
          }
          const list = visible();
          if (event.key === "j" || event.key === "ArrowDown") {
            if (list.length === 0) return;
            event.preventDefault();
            const cur = selected();
            const next = cur < 0 ? 0 : Math.min(list.length - 1, cur + 1);
            uiState.send.SelectIndex({ index: next, focus: true });
            return;
          }
          if (event.key === "k" || event.key === "ArrowUp") {
            if (list.length === 0) return;
            event.preventDefault();
            const cur = selected();
            const next = cur < 0 ? list.length - 1 : Math.max(0, cur - 1);
            uiState.send.SelectIndex({ index: next, focus: true });
            return;
          }
          if (event.key === "Enter" && selected() >= 0 && !hasInteractiveFocus()) {
            const album = list[selected()];
            if (album === undefined) return;
            event.preventDefault();
            if (Option.isSome(routerOpt)) {
              void run(routerOpt.value.navigate(albumRoute, { params: { albumId: album.id } }));
            }
          }
        };
        globalThis.document.addEventListener("keydown", onKeyDown);
        onCleanup(() => globalThis.document.removeEventListener("keydown", onKeyDown));
      }

      return h.section(
        { class: ui.page },
        PageHead({
          title: t("albums.title"),
          meta: () => {
            const count = visible().length;
            return count > 0 ? countLabel({ count, noun: "albums" }) : "";
          },
        }),
        Show({
          when: () => albums().length > 0 || favorite() || data.matches("Loading"),
          children: () =>
            h.div(
              { class: `inline-form catalogue-toolbar ${styles.toolbar}` },
              h.input({
                class: `input ${ui.input}`,
                type: "search",
                placeholder: t("albums.filterPlaceholder"),
                "aria-label": t("albums.filterPlaceholder"),
                value: filter,
                onInput: (event) => {
                  const nextFilter = event.currentTarget.value;
                  uiState.send.UpdatedFilter({ filter: nextFilter });
                  patchSearch({ filter: nextFilter });
                },
              }),
              h.select(
                {
                  class: `select ${ui.select}`,
                  "aria-label": t("albums.sort.label"),
                  value: sort,
                  onChange: (event) => {
                    const nextSort = parseAlbumSort(event.currentTarget.value);
                    uiState.send.SelectedSort({ sort: nextSort });
                    patchSearch({ sort: nextSort });
                  },
                },
                h.option({ value: "title" }, t("albums.sort.title")),
                h.option({ value: "artist" }, t("albums.sort.artist")),
                h.option({ value: "yearDesc" }, t("albums.sort.yearDesc")),
                h.option({ value: "tracksDesc" }, t("albums.sort.tracksDesc")),
              ),
              h.button(
                {
                  type: "button",
                  class: [
                    "btn",
                    ui.btn,
                    () =>
                      favorite()
                        ? `btn-primary ${ui.btnPrimary}`
                        : `btn-secondary ${ui.btnSecondary}`,
                  ],
                  "aria-pressed": () => (favorite() ? "true" : "false"),
                  onClick: () => {
                    const nextFavorite = !favorite();
                    data.send.Reload({ favorite: nextFavorite });
                    patchSearch({ favorite: nextFavorite });
                  },
                },
                t("annotation.favorites"),
              ),
            ),
        }),
        Show({
          when: () => data.matches("Loading"),
          children: () => SkeletonTiles(),
          fallback: Show({
            when: () => data.matches("Failed"),
            children: () =>
              LoadError({
                message: t("albums.loadFailed"),
                onRetry: () => data.send.Retry(),
              }),
            fallback: Show({
              when: () => albums().length === 0,
              children: () =>
                Show({
                  when: favorite,
                  children: () => EmptyState({ text: t("albums.favoritesEmpty") }),
                  fallback: EmptyState({
                    title: t("albums.empty.title"),
                    text: t("albums.empty.text"),
                    action: LinkButton({
                      href: discoverRoute.href(),
                      label: t("albums.empty.cta"),
                    }),
                  }),
                }),
              fallback: Show({
                when: () => visible().length === 0,
                children: () => EmptyState({ text: t("albums.filterEmpty") }),
                fallback: [
                  h.div(
                    { class: `grid album-grid ${ui.grid} ${ui.tileGrid}` },
                    For({
                      each: visible,
                      key: (album) => album.id,
                      children: (album, index) =>
                        AlbumTile({
                          album,
                          selected: () => index() === selected(),
                          focus: () => focusRequested() && index() === selected(),
                          onFocus: () => uiState.send.SelectIndex({ index: index(), focus: false }),
                          onFocusDone: () => uiState.send.ClearFocusRequest(),
                          onPlay: () => onPlayAlbum(album.id, album.title),
                        }),
                    }),
                  ),
                  LoadMoreButton({
                    loaded: () => albums().length,
                    total,
                    loading: loadingMore,
                    onLoadMore: () => data.send.LoadMore(),
                  }),
                ],
              }),
            }),
          }),
        }),
      );
    }),
);
