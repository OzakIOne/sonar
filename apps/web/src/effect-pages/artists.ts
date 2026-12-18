import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { component, For, Show } from "sigil/render";
import { Router } from "sigil/router";
import { computed, onCleanup } from "sigil/signal";
import { artistRoute, artistsRoute, discoverRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel } from "../lib/format.ts";
import { hasInteractiveFocus, hasOpenDialog } from "../lib/shortcuts.ts";
import { createTextMatcher } from "../lib/text-filter.ts";
import { ArtistTile } from "./album-tile.ts";
import {
  EmptyState,
  LinkButton,
  LoadError,
  LoadMoreButton,
  PageHead,
  SkeletonTiles,
  ui,
} from "./page-kit.ts";
import { ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import { Artist as ArtistSchema } from "./schemas.ts";

const t = createTranslator("fr");

type Artist = typeof ArtistSchema.Type;

const ArtistPage = Schema.Struct({ items: Schema.Array(ArtistSchema), total: Schema.Number });
const ArtistSort = Schema.Literals(["name", "albumsDesc", "tracksDesc"]);
type ArtistSort = typeof ArtistSort.Type;

const artistsPageSize = 60;

const styles = {
  toolbar: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    flexWrap: "wrap",
  }),
};

const parseArtistSort = (raw: string): ArtistSort => {
  if (raw === "albumsDesc" || raw === "tracksDesc") return raw;
  return "name";
};

const fetchArtistPage = (offset: number) =>
  fetchFailure(() =>
    api.library.artists({
      limit: artistsPageSize,
      offset,
      sort: "name",
    }),
  ).pipe(
    Effect.flatMap((page) => decodeInto(ArtistPage)({ items: page.items, total: page.total })),
  );

const ArtistsDataState = State({
  Loading: {},
  Failed: { error: ApiFailure },
  Ready: { items: Schema.Array(ArtistSchema), total: Schema.Number },
  LoadingMore: { items: Schema.Array(ArtistSchema), total: Schema.Number },
});

const ArtistsDataEvent = Event({
  Retry: {},
  LoadMore: {},
  $Loaded: { items: Schema.Array(ArtistSchema), total: Schema.Number },
  $Failed: { error: ApiFailure },
  $LoadedMore: { items: Schema.Array(ArtistSchema), total: Schema.Number },
  $FailedMore: {},
});

const appendUniqueArtists = (
  existing: ReadonlyArray<Artist>,
  incoming: ReadonlyArray<Artist>,
): ReadonlyArray<Artist> => {
  const seen = new Set(existing.map((artist) => artist.id));
  const merged = [...existing];
  for (const artist of incoming) {
    if (!seen.has(artist.id)) {
      seen.add(artist.id);
      merged.push(artist);
    }
  }
  return merged;
};

const artistsDataMachine = Machine.make({
  name: "artists-data",
  state: ArtistsDataState,
  event: ArtistsDataEvent,
  initial: ArtistsDataState.Loading,
})
  .on(ArtistsDataState.Loading, ArtistsDataEvent.$Loaded, ({ event }) =>
    ArtistsDataState.Ready({ items: event.items, total: event.total }),
  )
  .on(ArtistsDataState.Loading, ArtistsDataEvent.$Failed, ({ event }) =>
    ArtistsDataState.Failed({ error: event.error }),
  )
  .on(ArtistsDataState.Failed, ArtistsDataEvent.Retry, () => ArtistsDataState.Loading)
  .on(ArtistsDataState.Ready, ArtistsDataEvent.LoadMore, ({ state }) =>
    state.items.length < state.total
      ? ArtistsDataState.LoadingMore({ items: state.items, total: state.total })
      : state,
  )
  .on(ArtistsDataState.LoadingMore, ArtistsDataEvent.$LoadedMore, ({ state, event }) =>
    ArtistsDataState.Ready({
      items: appendUniqueArtists(state.items, event.items),
      total: event.total,
    }),
  )
  .on(ArtistsDataState.LoadingMore, ArtistsDataEvent.$FailedMore, ({ state }) =>
    ArtistsDataState.Ready({ items: state.items, total: state.total }),
  )
  .task(ArtistsDataState.Loading, () =>
    fetchArtistPage(0).pipe(
      Effect.match({
        onSuccess: ({ items, total }) => ArtistsDataEvent.$Loaded({ items, total }),
        onFailure: (error) => ArtistsDataEvent.$Failed({ error }),
      }),
    ),
  )
  .task(ArtistsDataState.LoadingMore, ({ state }) =>
    fetchArtistPage(state.items.length).pipe(
      Effect.match({
        onSuccess: ({ items, total }) => ArtistsDataEvent.$LoadedMore({ items, total }),
        onFailure: () => ArtistsDataEvent.$FailedMore,
      }),
    ),
  );

const frCollator = new Intl.Collator("fr", { sensitivity: "base" });

const visibleArtistsOf = ({
  artists,
  filter,
  sort,
}: {
  readonly artists: ReadonlyArray<Artist>;
  readonly filter: string;
  readonly sort: ArtistSort;
}): ReadonlyArray<Artist> => {
  const matches = createTextMatcher(filter);
  const filtered =
    filter.trim().length === 0 ? artists : artists.filter((artist) => matches(artist.name));
  return [...filtered].sort((left, right) => {
    switch (sort) {
      case "albumsDesc":
        return right.albumCount - left.albumCount || frCollator.compare(left.name, right.name);
      case "tracksDesc":
        return right.trackCount - left.trackCount || frCollator.compare(left.name, right.name);
      case "name":
        return frCollator.compare(left.name, right.name);
    }
  });
};

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
};

export const ArtistsPage = component(
  (props: { readonly q?: string | undefined; readonly sort?: string | undefined }) =>
    Effect.gen(function* () {
      const routerOpt = yield* Effect.serviceOption(Router);
      const run = yield* FiberSet.makeRuntime();
      const data = yield* useMachine(artistsDataMachine);

      const uiMachine = valueMachine({
        name: "artists-ui",
        schema: Schema.Struct({
          selected: Schema.Number,
          focusRequested: Schema.Boolean,
          filter: Schema.String,
          sort: ArtistSort,
        }),
        initial: {
          selected: -1,
          focusRequested: false,
          filter: props.q ?? "",
          sort: parseArtistSort(props.sort ?? ""),
        },
        events: {
          UpdatedFilter: { filter: Schema.String },
          SelectedSort: { sort: ArtistSort },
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

      const artists = computed<ReadonlyArray<Artist>>(() => {
        const s = data.state();
        return s._tag === "Ready" || s._tag === "LoadingMore" ? s.items : [];
      });
      const total = computed(() => {
        const s = data.state();
        return s._tag === "Ready" || s._tag === "LoadingMore" ? s.total : 0;
      });
      const loadingMore = () => data.matches("LoadingMore");

      const visible = computed(() =>
        visibleArtistsOf({
          artists: artists(),
          filter: filter(),
          sort: sort(),
        }),
      );

      const patchSearch = (nextFilter: string, nextSort: ArtistSort) => {
        if (Option.isNone(routerOpt)) return;
        const q = nextFilter.trim().length > 0 ? nextFilter : undefined;
        const sortParam = nextSort === "name" ? undefined : nextSort;
        void run(
          routerOpt.value.navigate(artistsRoute, {
            search: {
              ...(q !== undefined ? { q } : {}),
              ...(sortParam !== undefined ? { sort: sortParam } : {}),
            },
            replace: true,
          }),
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
            const artist = list[selected()];
            if (artist === undefined) return;
            event.preventDefault();
            if (Option.isSome(routerOpt)) {
              void run(routerOpt.value.navigate(artistRoute, { params: { artistId: artist.id } }));
            }
          }
        };
        globalThis.document.addEventListener("keydown", onKeyDown);
        onCleanup(() => globalThis.document.removeEventListener("keydown", onKeyDown));
      }

      return h.section(
        { class: ui.page },
        PageHead({
          title: t("artists.title"),
          meta: () => {
            const count = visible().length;
            return count > 0 ? countLabel({ count, noun: "artists" }) : "";
          },
        }),
        Show({
          when: () => artists().length > 0,
          children: () =>
            h.div(
              { class: `inline-form catalogue-toolbar ${styles.toolbar}` },
              h.input({
                class: `input ${ui.input}`,
                type: "search",
                placeholder: t("artists.filterPlaceholder"),
                "aria-label": t("artists.filterPlaceholder"),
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
                  "aria-label": t("artists.sort.label"),
                  value: sort,
                  onChange: (event) => {
                    const nextSort = parseArtistSort(event.currentTarget.value);
                    uiState.send.SelectedSort({ sort: nextSort });
                    patchSearch(filter(), nextSort);
                  },
                },
                h.option({ value: "name" }, t("artists.sort.name")),
                h.option({ value: "albumsDesc" }, t("artists.sort.albumsDesc")),
                h.option({ value: "tracksDesc" }, t("artists.sort.tracksDesc")),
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
                message: t("artists.loadFailed"),
                onRetry: () => data.send.Retry(),
              }),
            fallback: Show({
              when: () => artists().length === 0,
              children: () =>
                EmptyState({
                  title: t("artists.empty.title"),
                  text: t("artists.empty.text"),
                  action: LinkButton({ href: discoverRoute.href(), label: t("artists.empty.cta") }),
                }),
              fallback: Show({
                when: () => visible().length === 0,
                children: () => EmptyState({ text: t("artists.filterEmpty") }),
                fallback: [
                  h.div(
                    { class: `grid artist-grid ${ui.grid} ${ui.tileGrid}` },
                    For({
                      each: visible,
                      key: (artist) => artist.id,
                      children: (artist, index) =>
                        ArtistTile({
                          artist,
                          selected: () => index() === selected(),
                          focus: () => focusRequested() && index() === selected(),
                          onFocus: () => uiState.send.SelectIndex({ index: index(), focus: false }),
                          onFocusDone: () => uiState.send.ClearFocusRequest(),
                        }),
                    }),
                  ),
                  LoadMoreButton({
                    loaded: () => artists().length,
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
