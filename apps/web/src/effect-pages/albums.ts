import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { component, For, Show } from "sigil/render";
import { Router } from "sigil/router";
import { computed, onCleanup } from "sigil/signal";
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

const t = createTranslator("fr");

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

const fetchAlbumPage = (offset: number) =>
  fetchFailure(() =>
    api.library.albums({
      limit: albumsPageSize,
      offset,
      sort: "title",
    }),
  ).pipe(Effect.flatMap((page) => decodeInto(AlbumPage)({ items: page.items, total: page.total })));

const AlbumsDataState = State({
  Loading: {},
  Failed: { error: ApiFailure },
  Ready: { items: Schema.Array(AlbumSchema), total: Schema.Number },
  LoadingMore: { items: Schema.Array(AlbumSchema), total: Schema.Number },
});

const AlbumsDataEvent = Event({
  Retry: {},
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

const albumsDataMachine = Machine.make({
  name: "albums-data",
  state: AlbumsDataState,
  event: AlbumsDataEvent,
  initial: AlbumsDataState.Loading,
})
  .on(AlbumsDataState.Loading, AlbumsDataEvent.$Loaded, ({ event }) =>
    AlbumsDataState.Ready({ items: event.items, total: event.total }),
  )
  .on(AlbumsDataState.Loading, AlbumsDataEvent.$Failed, ({ event }) =>
    AlbumsDataState.Failed({ error: event.error }),
  )
  .on(AlbumsDataState.Failed, AlbumsDataEvent.Retry, () => AlbumsDataState.Loading)
  .on(AlbumsDataState.Ready, AlbumsDataEvent.LoadMore, ({ state }) =>
    state.items.length < state.total
      ? AlbumsDataState.LoadingMore({ items: state.items, total: state.total })
      : state,
  )
  .on(AlbumsDataState.LoadingMore, AlbumsDataEvent.$LoadedMore, ({ state, event }) =>
    AlbumsDataState.Ready({
      items: appendUniqueAlbums(state.items, event.items),
      total: event.total,
    }),
  )
  .on(AlbumsDataState.LoadingMore, AlbumsDataEvent.$FailedMore, ({ state }) =>
    AlbumsDataState.Ready({ items: state.items, total: state.total }),
  )
  .task(AlbumsDataState.Loading, () =>
    fetchAlbumPage(0).pipe(
      Effect.match({
        onSuccess: ({ items, total }) => AlbumsDataEvent.$Loaded({ items, total }),
        onFailure: (error) => AlbumsDataEvent.$Failed({ error }),
      }),
    ),
  )
  .task(AlbumsDataState.LoadingMore, ({ state }) =>
    fetchAlbumPage(state.items.length).pipe(
      Effect.match({
        onSuccess: ({ items, total }) => AlbumsDataEvent.$LoadedMore({ items, total }),
        onFailure: () => AlbumsDataEvent.$FailedMore,
      }),
    ),
  );

const frCollator = new Intl.Collator("fr", { sensitivity: "base" });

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
          frCollator.compare(left.artist, right.artist) ||
          frCollator.compare(left.album.title, right.album.title),
      )
      .map((entry) => entry.album);
  }
  return [...filtered].sort((left, right) => {
    switch (sort) {
      case "yearDesc":
        return (
          (right.year ?? -1) - (left.year ?? -1) || frCollator.compare(left.title, right.title)
        );
      case "tracksDesc":
        return right.trackCount - left.trackCount || frCollator.compare(left.title, right.title);
      case "title":
        return frCollator.compare(left.title, right.title);
    }
  });
};

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

export const AlbumsPage = component(
  (props: { readonly q?: string | undefined; readonly sort?: string | undefined }) =>
    Effect.gen(function* () {
      const routerOpt = yield* Effect.serviceOption(Router);
      const run = yield* FiberSet.makeRuntime<Toasts>();
      const data = yield* useMachine(albumsDataMachine);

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
          filter: props.q ?? "",
          sort: parseAlbumSort(props.sort ?? ""),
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
      const loadingMore = () => data.matches("LoadingMore");

      const visible = computed(() =>
        visibleAlbumsOf({
          albums: albums(),
          filter: filter(),
          sort: sort(),
        }),
      );

      const patchSearch = (nextFilter: string, nextSort: AlbumSort) => {
        if (Option.isNone(routerOpt)) return;
        const q = nextFilter.trim().length > 0 ? nextFilter : undefined;
        const sortParam = nextSort === "title" ? undefined : nextSort;
        void run(
          routerOpt.value.navigate(albumsRoute, {
            search: {
              ...(q !== undefined ? { q } : {}),
              ...(sortParam !== undefined ? { sort: sortParam } : {}),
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
          when: () => albums().length > 0,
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
                  patchSearch(nextFilter, sort());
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
                    patchSearch(filter(), nextSort);
                  },
                },
                h.option({ value: "title" }, t("albums.sort.title")),
                h.option({ value: "artist" }, t("albums.sort.artist")),
                h.option({ value: "yearDesc" }, t("albums.sort.yearDesc")),
                h.option({ value: "tracksDesc" }, t("albums.sort.tracksDesc")),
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
                EmptyState({
                  title: t("albums.empty.title"),
                  text: t("albums.empty.text"),
                  action: LinkButton({ href: discoverRoute.href(), label: t("albums.empty.cta") }),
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
