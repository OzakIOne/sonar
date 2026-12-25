import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { Route } from "sigil/router";
import { computed } from "sigil/signal";
import { searchRoute, settingsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import { albumHref, artistHref } from "./album-tile.ts";
import { EmptyState, LinkButton, LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { type ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import { DiscogsDiscoverResponse } from "./schemas.ts";

const YEAR_PATTERN = /^\d{4}$/;
const DISCOGS_LIMIT = 20;

const DiscogsType = Schema.Literals(["master", "release", "artist"]);
type DiscogsTypeValue = typeof DiscogsType.Type;

const discogsKeys = Route.keys<{ explore: string }>();

const DiscogsFilters = Schema.Struct({
  q: Schema.String,
  genre: Schema.String,
  style: Schema.String,
  year: Schema.String,
  label: Schema.String,
  type: DiscogsType,
});
type DiscogsFiltersValue = typeof DiscogsFilters.Type;

const EMPTY_FILTERS: DiscogsFiltersValue = {
  q: "",
  genre: "",
  style: "",
  year: "",
  label: "",
  type: "master",
};

const hasAnyFilter = (filters: DiscogsFiltersValue): boolean =>
  filters.q.trim().length > 0 ||
  filters.genre.trim().length > 0 ||
  filters.style.trim().length > 0 ||
  filters.year.trim().length > 0 ||
  filters.label.trim().length > 0;

const filterKey = (filters: DiscogsFiltersValue): string =>
  JSON.stringify([
    filters.type,
    filters.q.trim().toLowerCase(),
    filters.genre.trim().toLowerCase(),
    filters.style.trim().toLowerCase(),
    filters.year.trim(),
    filters.label.trim().toLowerCase(),
  ]);

const styles = {
  section: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  grid: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
    gap: "3",
  }),
  field: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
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
  cover: css.class({
    width: "44px",
    height: "44px",
    borderRadius: "sm",
    objectFit: "cover",
    flexShrink: "0",
  }),
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    minWidth: "0",
    flex: "1",
  }),
  chips: css.class({
    display: "flex",
    flexWrap: "wrap",
    gap: "1",
  }),
};

const DiscoverDiscogsQuery = Query.make({
  name: "catalogue/DiscoverDiscogs",
  arg: DiscogsFilters,
  lookup: (filters) => {
    if (!hasAnyFilter(filters)) return Effect.succeed({ items: [] });
    return fetchFailure(() =>
      api.discovery.discogs({
        ...(filters.q.trim().length > 0 ? { q: filters.q.trim() } : {}),
        ...(filters.genre.trim().length > 0 ? { genre: filters.genre.trim() } : {}),
        ...(filters.style.trim().length > 0 ? { style: filters.style.trim() } : {}),
        ...(filters.year.trim().length > 0 ? { year: filters.year.trim() } : {}),
        ...(filters.label.trim().length > 0 ? { label: filters.label.trim() } : {}),
        type: filters.type,
        limit: DISCOGS_LIMIT,
      }),
    ).pipe(Effect.flatMap(decodeInto(DiscogsDiscoverResponse)));
  },
  keys: (filters) => [discogsKeys("explore", filterKey(filters))],
  staleTime: 60_000,
});

const discogsFormMachine = valueMachine({
  name: "discover-discogs",
  schema: Schema.Struct({
    draft: DiscogsFilters,
    submitted: Schema.NullOr(DiscogsFilters),
    yearError: Schema.Boolean,
  }),
  initial: { draft: EMPTY_FILTERS, submitted: null, yearError: false },
  events: {
    Edit: {
      field: Schema.Literals(["q", "genre", "style", "year", "label"]),
      value: Schema.String,
    },
    SetType: { value: DiscogsType },
    Submit: {},
  },
  on: {
    Edit: (state, { field, value }) => ({
      ...state,
      draft: { ...state.draft, [field]: value },
      yearError: field === "year" ? false : state.yearError,
    }),
    SetType: (state, { value }) => ({
      ...state,
      draft: { ...state.draft, type: value },
    }),
    Submit: (state) => {
      const year = state.draft.year.trim();
      if (year.length > 0 && !YEAR_PATTERN.test(year)) {
        return { ...state, yearError: true };
      }
      if (!hasAnyFilter(state.draft)) {
        return { ...state, submitted: null, yearError: false };
      }
      return { ...state, submitted: state.draft, yearError: false };
    },
  },
});

const failureOf = <Value>(
  result: AsyncResult.AsyncResult<Value, ApiFailure>,
): ApiFailure | undefined =>
  AsyncResult.isFailure(result) ? Option.getOrUndefined(AsyncResult.error(result)) : undefined;

const joinParts = (parts: ReadonlyArray<string | number | null>): string =>
  parts
    .filter((part) => part !== null && String(part).trim().length > 0)
    .map(String)
    .join(" · ");

const lookupQueryFor = (item: {
  readonly title: string;
  readonly artists: ReadonlyArray<string>;
}): string => [...item.artists.slice(0, 1), item.title].join(" ").trim();

const textInput = (input: {
  readonly id: string;
  readonly label: string;
  readonly placeholder: string;
  readonly value: () => string;
  readonly onInput: (value: string) => void;
}) =>
  h.div(
    { class: styles.field },
    h.label({ for: input.id, class: ui.label }, input.label),
    h.input({
      id: input.id,
      class: `input ${ui.input}`,
      type: "text",
      autocomplete: "off",
      placeholder: input.placeholder,
      value: input.value,
      onInput: (event) => input.onInput(event.currentTarget.value),
    }),
  );

export const DiscogsExplorer = component(() =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const form = yield* useMachine(discogsFormMachine);

    const draft = form.select((state) => state.draft);
    const submitted = form.select((state) => state.submitted);
    const yearError = form.select((state) => state.yearError);

    const queryResult = yield* DiscoverDiscogsQuery.use(() => submitted() ?? EMPTY_FILTERS);
    const error = computed(() => failureOf(queryResult()));

    const onRetry = () => {
      const active = submitted();
      if (active !== null) {
        void run(reactivity.invalidate([discogsKeys("explore", filterKey(active))]));
      }
    };

    return h.section(
      { class: `discover-discogs ${styles.section}`, "aria-labelledby": "discover-discogs-title" },
      h.div(
        h.h2({ id: "discover-discogs-title", class: ui.sectionTitle }, t("discover.discogs.title")),
        h.p({ class: `muted ${ui.muted}` }, t("discover.discogs.description")),
      ),
      h.form(
        {
          class: `panel ${ui.card} ${styles.section}`,
          novalidate: true,
          onSubmit: (event) => {
            event.preventDefault();
            form.send.Submit();
          },
        },
        h.div(
          { class: styles.grid },
          textInput({
            id: "discogs-q",
            label: t("discover.discogs.query"),
            placeholder: t("discover.discogs.queryPlaceholder"),
            value: () => draft().q,
            onInput: (value) => form.send.Edit({ field: "q", value }),
          }),
          textInput({
            id: "discogs-genre",
            label: t("discover.discogs.genre"),
            placeholder: t("discover.discogs.genrePlaceholder"),
            value: () => draft().genre,
            onInput: (value) => form.send.Edit({ field: "genre", value }),
          }),
          textInput({
            id: "discogs-style",
            label: t("discover.discogs.style"),
            placeholder: t("discover.discogs.stylePlaceholder"),
            value: () => draft().style,
            onInput: (value) => form.send.Edit({ field: "style", value }),
          }),
          textInput({
            id: "discogs-year",
            label: t("discover.discogs.year"),
            placeholder: t("discover.discogs.yearPlaceholder"),
            value: () => draft().year,
            onInput: (value) => form.send.Edit({ field: "year", value }),
          }),
          textInput({
            id: "discogs-label",
            label: t("discover.discogs.label"),
            placeholder: t("discover.discogs.labelPlaceholder"),
            value: () => draft().label,
            onInput: (value) => form.send.Edit({ field: "label", value }),
          }),
          h.div(
            { class: styles.field },
            h.label({ for: "discogs-type", class: ui.label }, t("discover.discogs.type")),
            h.select(
              {
                id: "discogs-type",
                class: `select ${ui.select}`,
                value: () => draft().type,
                onChange: (event) => {
                  const raw = event.currentTarget.value;
                  const next: DiscogsTypeValue =
                    raw === "release" || raw === "artist" ? raw : "master";
                  form.send.SetType({ value: next });
                },
              },
              h.option({ value: "master" }, t("discover.discogs.typeMaster")),
              h.option({ value: "release" }, t("discover.discogs.typeRelease")),
              h.option({ value: "artist" }, t("discover.discogs.typeArtist")),
            ),
          ),
        ),
        Show({
          when: yearError,
          children: () =>
            h.p({ class: ui.error, role: "alert" }, t("discover.discogs.invalidYear")),
        }),
        h.div(
          { class: styles.actions },
          h.button(
            { type: "submit", class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}` },
            t("discover.discogs.submit"),
          ),
        ),
      ),
      Show({
        when: () => submitted() === null,
        children: () => EmptyState({ text: t("discover.discogs.prompt") }),
        fallback: Show({
          when: () => error() !== undefined,
          children: () =>
            Show({
              when: () => {
                const code = error()?.code;
                return code === "provider_unavailable" || code === "provider_disabled";
              },
              children: () =>
                EmptyState({
                  text: t("discover.discogs.unconfigured"),
                  action: LinkButton({
                    href: settingsRoute.href(),
                    label: t("discover.discogs.configure"),
                    primary: false,
                  }),
                }),
              fallback: LoadError({ message: t("error.loadFailed"), onRetry }),
            }),
          fallback: Show({
            when: () => {
              const current = queryResult();
              return AsyncResult.isSuccess(current) ? current.value.items : null;
            },
            fallback: SkeletonRows(5),
            children: (items) =>
              Show({
                when: () => items().length === 0,
                children: () => EmptyState({ text: t("discover.discogs.empty") }),
                fallback: h.div(
                  { class: `panel ${ui.card}` },
                  For({
                    each: items,
                    key: (item) => `${item.type}:${item.id}`,
                    children: (item) => {
                      const meta = joinParts([
                        item.artists.join(" · "),
                        item.year,
                        item.label,
                        item.format,
                        item.country,
                      ]);
                      const tags = [...new Set([...item.genres, ...item.styles])].slice(0, 4);
                      const ownedHref =
                        item.ownedId === null
                          ? null
                          : item.type === "artist"
                            ? artistHref(item.ownedId)
                            : albumHref(item.ownedId);
                      const deezerQuery = lookupQueryFor(item);
                      return h.div(
                        { class: `row discogs-row ${styles.row}` },
                        item.coverUrl === null
                          ? null
                          : h.img({ class: styles.cover, src: item.coverUrl, alt: "" }),
                        h.div(
                          { class: styles.titleCol },
                          h.a(
                            {
                              href: item.url,
                              target: "_blank",
                              rel: "noopener noreferrer",
                              title: t("discover.discogs.open"),
                            },
                            item.title,
                          ),
                          meta.length > 0 ? h.small({ class: ui.muted }, meta) : null,
                          tags.length > 0
                            ? h.div(
                                { class: styles.chips },
                                ...tags.map((tag) => h.span({ class: `chip ${ui.badge}` }, tag)),
                              )
                            : null,
                        ),
                        ownedHref !== null
                          ? h.a(
                              { class: `chip ${ui.badge}`, href: ownedHref },
                              t("search.remote.owned"),
                            )
                          : deezerQuery.length > 0
                            ? h.a(
                                {
                                  class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                                  href: searchRoute.href({ search: { q: deezerQuery } }),
                                },
                                t("discover.discogs.findOnDeezer"),
                              )
                            : null,
                      );
                    },
                  }),
                ),
              }),
          }),
        }),
      }),
    );
  }),
);
