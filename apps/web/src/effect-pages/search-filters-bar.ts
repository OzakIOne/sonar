import type { MessageKey } from "@sonar/i18n";
import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { Query } from "sigil/query";
import { component } from "sigil/render";
import { Router } from "sigil/router";
import { queryRoute, searchRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import {
  addFilterToken,
  clearFilterTokens,
  hasFilterToken,
  removeFilterToken,
  splitSearchQuery,
  toggleFilterToken,
} from "../lib/search-filters.ts";
import { ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { TagList } from "./schemas.ts";

export type SearchScope = "all" | "track" | "album" | "artist" | "tag";

const SCOPES: ReadonlyArray<{ readonly value: SearchScope; readonly label: MessageKey }> = [
  { value: "all", label: "search.scope.all" },
  { value: "track", label: "search.tracks" },
  { value: "album", label: "search.albums" },
  { value: "artist", label: "search.artists" },
  { value: "tag", label: "search.tags" },
];

const QUICK_FILTERS: ReadonlyArray<{ readonly token: string; readonly label: MessageKey }> = [
  { token: "is:favorite", label: "search.filters.favorites" },
  { token: "rating:>=4", label: "search.filters.topRated" },
  { token: "is:untagged", label: "search.filters.untagged" },
];

const AvailableSearchTagsQuery = Query.make({
  name: "search/AvailableTags",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.tags.list({ limit: 200, sort: "facet" })).pipe(
      Effect.flatMap(decodeInto(TagList)),
      Effect.map((page) => page.items),
      Effect.catch(() => Effect.succeed([])),
    ),
  keys: () => [sonarKeys("tags")],
  staleTime: 60_000,
});

const styles = {
  bar: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
    padding: "3",
    borderRadius: "md",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    backgroundColor: "surface1",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    flexWrap: "wrap",
  }),
  controls: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
    minWidth: "0",
  }),
  tagSelect: css.class({
    minWidth: "180px",
    maxWidth: "240px",
    height: "controlSm",
    fontSize: "xs",
  }),
  pill: css.class({
    display: "inline-flex",
    alignItems: "center",
    minHeight: "controlSm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    borderRadius: "full",
    paddingInline: "3",
    paddingBlock: "1",
    backgroundColor: "surface2",
    color: "fgMuted",
    fontSize: "xs",
    fontWeight: "medium",
    cursor: "pointer",
    whiteSpace: "nowrap",
  }),
  pillActive: css.class({
    display: "inline-flex",
    alignItems: "center",
    minHeight: "controlSm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "accentMuted",
    borderRadius: "full",
    paddingInline: "3",
    paddingBlock: "1",
    backgroundColor: "accentSoft",
    color: "accent",
    fontSize: "xs",
    fontWeight: "semibold",
    cursor: "pointer",
    whiteSpace: "nowrap",
  }),
  activeRow: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    flexWrap: "wrap",
    paddingTop: "2",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
  chipList: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1.5",
    flexWrap: "wrap",
  }),
  chip: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "1.5",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "accentMuted",
    borderRadius: "full",
    paddingInline: "2.5",
    paddingBlock: "1",
    backgroundColor: "accentSoft",
    color: "accent",
    fontFamily: "mono",
    fontSize: "xs",
    cursor: "pointer",
  }),
  scopeGroup: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
    flexWrap: "wrap",
  }),
};

export const SearchFiltersBar = component(
  (props: {
    readonly q: string;
    readonly scope?: () => SearchScope;
    readonly onScope?: (scope: SearchScope) => void;
  }) =>
    Effect.gen(function* () {
      const router = yield* Router;
      const run = yield* FiberSet.makeRuntime();
      const tagsResult = yield* AvailableSearchTagsQuery.use(() => ({}));
      const split = splitSearchQuery(props.q);

      const applyQuery = (next: string) => {
        const trimmed = next.trim();
        void run(
          router.navigate(searchRoute, {
            search: trimmed.length === 0 ? {} : { q: trimmed },
          }),
        );
      };

      const tagSelect = () => {
        const current = tagsResult();
        const tags = AsyncResult.isSuccess(current) ? current.value : [];
        return h.select(
          {
            class: `select ${ui.select} ${styles.tagSelect}`,
            "aria-label": t("search.filters.tagPlaceholder"),
            value: "",
            onChange: (event) => {
              const chosen = event.currentTarget.value;
              if (chosen.length === 0) return;
              event.currentTarget.value = "";
              applyQuery(addFilterToken(props.q, chosen));
            },
          },
          h.option({ value: "" }, t("search.filters.tagPlaceholder")),
          ...tags.map((tag) => {
            const token = `${tag.facet}:${tag.slug}`;
            return h.option({ value: token }, `${tag.name} (${tag.facet})`);
          }),
        );
      };

      return h.div(
        {
          class: `search-filters-bar ${styles.bar}`,
          role: "region",
          "aria-label": t("search.filters.label"),
        },
        h.div(
          { class: styles.row },
          h.div(
            { class: styles.controls },
            tagSelect,
            ...QUICK_FILTERS.map((item) => {
              const active = hasFilterToken(props.q, item.token);
              return h.button(
                {
                  type: "button",
                  class: active ? styles.pillActive : styles.pill,
                  "aria-pressed": active ? "true" : "false",
                  onClick: () => applyQuery(toggleFilterToken(props.q, item.token)),
                },
                t(item.label),
              );
            }),
          ),
          props.scope !== undefined && props.onScope !== undefined
            ? h.div(
                { class: styles.scopeGroup, role: "group", "aria-label": t("search.title") },
                ...SCOPES.map((item) =>
                  h.button(
                    {
                      type: "button",
                      class: () =>
                        props.scope?.() === item.value ? styles.pillActive : styles.pill,
                      "aria-pressed": () => (props.scope?.() === item.value ? "true" : "false"),
                      onClick: () => props.onScope?.(item.value),
                    },
                    t(item.label),
                  ),
                ),
              )
            : null,
        ),
        split.filters.length === 0
          ? null
          : h.div(
              { class: styles.activeRow },
              h.div(
                { class: styles.chipList },
                ...split.filters.map((filter) =>
                  h.button(
                    {
                      type: "button",
                      class: styles.chip,
                      "aria-label": t("search.filters.remove", { filter: filter.canonical }),
                      onClick: () => applyQuery(removeFilterToken(props.q, filter.canonical)),
                    },
                    `${filter.canonical} ×`,
                  ),
                ),
              ),
              h.div(
                { class: styles.controls },
                h.a(
                  {
                    class: ui.link,
                    href: queryRoute.href({ search: { query: split.queryExpr } }),
                  },
                  t("search.filters.openQuery"),
                ),
                h.button(
                  {
                    type: "button",
                    class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                    onClick: () => applyQuery(clearFilterTokens(props.q)),
                  },
                  t("search.filters.clear"),
                ),
              ),
            ),
      );
    }),
);
