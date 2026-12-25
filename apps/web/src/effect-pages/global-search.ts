import { Effect, FiberSet, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component } from "sigil/render";
import { Router } from "sigil/router";
import { computed, watch } from "sigil/signal";
import { searchRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import {
  applySearchCompletion,
  suggestSearchCompletions,
  type SearchSuggestion,
} from "../lib/search-autocomplete.ts";
import { SvgIcon, ui } from "./page-kit.ts";
import { TagList } from "./schemas.ts";

const searchIcon = ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"];
const LISTBOX_ID = "global-search-suggestions";

const styles = {
  form: css.class({
    position: "relative",
    display: "flex",
    alignItems: "center",
    flex: "1 1 auto",
    minWidth: "0",
    maxWidth: "560px",
    color: "fgSubtle",
    _focusWithin: { color: "fg" },
  }),
  icon: css.class({
    position: "absolute",
    insetBlock: "0",
    insetInlineStart: "3",
    display: "flex",
    alignItems: "center",
    color: "inherit",
    pointerEvents: "none",
    transition: "color var(--dur-hover) ease",
  }),
  input: css.class({
    width: "full",
    minWidth: "0",
    height: "controlMd",
    paddingLeft: "10",
    paddingRight: "3",
    borderRadius: "full",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    backgroundColor: "surface2",
    color: "fg",
    fontSize: "sm",
    appearance: "none",
    transition: "border-color var(--dur-hover) ease, background-color var(--dur-hover) ease",
    _placeholder: { color: "fgSubtle", opacity: 1 },
    _hover: { borderColor: "border" },
    _focusVisible: {
      borderColor: "focusRing",
      backgroundColor: "surface1",
      outlineWidth: "3px",
      outlineStyle: "solid",
      outlineColor: "accentSoft",
      outlineOffset: "0",
    },
    coarse: { fontSize: "16px" },
    "&::-webkit-search-decoration": { appearance: "none" },
  }),
  dropdown: css.class({
    position: "absolute",
    top: "calc(100% + 6px)",
    left: "0",
    right: "0",
    zIndex: 40,
    display: "flex",
    flexDirection: "column",
    gap: "1",
    padding: "1",
    maxHeight: "300px",
    overflowY: "auto",
    borderRadius: "md",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surfaceOverlay",
    boxShadow: "s1",
  }),
  option: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    width: "full",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
  }),
  optionActive: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    width: "full",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "accentSoft",
    color: "accent",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
  }),
  optionLabel: css.class({
    fontWeight: "medium",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  optionDetail: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    color: "fgMuted",
    flexShrink: 0,
  }),
};

const TagSummary = Schema.Struct({
  id: Schema.String,
  facet: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  aliases: Schema.Array(Schema.String),
});

const searchMachine = valueMachine({
  name: "global-search",
  schema: Schema.Struct({
    query: Schema.String,
    open: Schema.Boolean,
    activeIndex: Schema.Number,
    tags: Schema.Array(TagSummary),
  }),
  initial: { query: "", open: false, activeIndex: -1, tags: [] },
  events: {
    SetQuery: { query: Schema.String },
    SyncFromRoute: { query: Schema.String },
    Open: {},
    Close: {},
    SetActive: { index: Schema.Number },
    AppliedSuggestion: { query: Schema.String },
    LoadedTags: { tags: Schema.Array(TagSummary) },
  },
  on: {
    SetQuery: (state, { query }) => ({ ...state, query, open: true, activeIndex: -1 }),
    SyncFromRoute: (state, { query }) => ({ ...state, query, open: false, activeIndex: -1 }),
    Open: (state) => ({ ...state, open: true, activeIndex: -1 }),
    Close: (state) => ({ ...state, open: false, activeIndex: -1 }),
    SetActive: (state, { index }) => ({ ...state, activeIndex: index }),
    AppliedSuggestion: (state, { query }) => ({ ...state, query, open: true, activeIndex: -1 }),
    LoadedTags: (state, { tags }) => ({ ...state, tags }),
  },
});

const queryFromLocation = (location: {
  readonly pathname: string;
  readonly search: string;
}): string =>
  location.pathname === "/search" ? (new URLSearchParams(location.search).get("q") ?? "") : "";

export const GlobalSearch = component(() =>
  Effect.gen(function* () {
    const router = yield* Router;
    const run = yield* FiberSet.makeRuntime();
    const state = yield* useMachine(searchMachine);
    const query = state.select((current) => current.query);
    const routeQuery = computed(() => queryFromLocation(router.location()));

    let tagsFetched = false;
    let inputElement: HTMLInputElement | null = null;

    const ensureTagsLoaded = () => {
      if (tagsFetched) return;
      tagsFetched = true;
      void run(
        Effect.tryPromise(() => api.tags.list({ limit: 200, sort: "facet" })).pipe(
          Effect.flatMap((raw) => Schema.decodeUnknownEffect(TagList)(raw)),
          Effect.tap((list) =>
            Effect.sync(() =>
              state.send.LoadedTags({
                tags: list.items.map((item) => ({
                  id: item.id,
                  facet: item.facet,
                  slug: item.slug,
                  name: item.name,
                  aliases: item.aliases,
                })),
              }),
            ),
          ),
          Effect.catch(() => Effect.void),
        ),
      );
    };

    const suggestions = computed(() => {
      const current = state.value();
      if (!current.open) return [];
      return suggestSearchCompletions({ query: current.query, tags: current.tags });
    });

    const applySuggestion = (suggestion: SearchSuggestion) => {
      const next = applySearchCompletion(state.value().query, suggestion);
      state.send.AppliedSuggestion({ query: next });
      queueMicrotask(() => {
        if (inputElement === null) return;
        inputElement.focus();
        inputElement.setSelectionRange(next.length, next.length);
      });
    };

    watch(() => {
      state.send.SyncFromRoute({ query: routeQuery() });
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      const items = suggestions();
      const current = state.value();
      if (event.key === "Escape") {
        if (current.open) {
          event.preventDefault();
          state.send.Close();
        }
        return;
      }
      if (items.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        const nextIndex = (current.activeIndex + 1) % items.length;
        state.send.SetActive({ index: nextIndex });
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        const nextIndex = current.activeIndex <= 0 ? items.length - 1 : current.activeIndex - 1;
        state.send.SetActive({ index: nextIndex });
        return;
      }
      if (event.key === "Tab") {
        const picked = items[current.activeIndex >= 0 ? current.activeIndex : 0];
        if (picked !== undefined) {
          event.preventDefault();
          applySuggestion(picked);
        }
        return;
      }
      if (event.key === "Enter" && current.activeIndex >= 0) {
        const picked = items[current.activeIndex];
        if (picked !== undefined) {
          event.preventDefault();
          applySuggestion(picked);
        }
      }
    };

    const dropdown = () => {
      const items = suggestions();
      if (items.length === 0) return null;
      const activeIndex = state.value().activeIndex;
      return h.div(
        {
          id: LISTBOX_ID,
          role: "listbox",
          "aria-label": t("search.filters.suggestions"),
          class: `global-search-suggestions ${styles.dropdown}`,
        },
        ...items.map((item, index) =>
          h.button(
            {
              type: "button",
              role: "option",
              "aria-selected": activeIndex === index ? "true" : "false",
              class: activeIndex === index ? styles.optionActive : styles.option,
              onMouseDown: (event) => event.preventDefault(),
              onClick: () => applySuggestion(item),
            },
            h.span({ class: styles.optionLabel }, item.label),
            h.span({ class: `muted ${ui.muted} ${styles.optionDetail}` }, item.detail),
          ),
        ),
      );
    };

    return h.form(
      {
        class: `global-search ${styles.form}`,
        role: "search",
        "aria-label": t("search.label"),
        method: "get",
        action: searchRoute.href(),
        onSubmit: (event) => {
          event.preventDefault();
          state.send.Close();
          const value = query().trim();
          void run(
            router.navigate(searchRoute, { search: value.length === 0 ? {} : { q: value } }),
          );
        },
      },
      h.span(
        { class: `global-search-icon ${styles.icon}`, "aria-hidden": "true" },
        SvgIcon(searchIcon),
      ),
      h.input({
        type: "search",
        name: "q",
        autocomplete: "off",
        class: `input global-search-input ${styles.input}`,
        role: "combobox",
        "aria-label": t("search.label"),
        "aria-autocomplete": "list",
        "aria-controls": LISTBOX_ID,
        "aria-expanded": () => (suggestions().length > 0 ? "true" : "false"),
        placeholder: t("search.navbar.placeholder"),
        ref: (element) => {
          inputElement = element;
        },
        value: query,
        onFocus: () => {
          ensureTagsLoaded();
          state.send.Open();
        },
        onBlur: () => state.send.Close(),
        onKeyDown: handleKeyDown,
        onInput: (event) => {
          ensureTagsLoaded();
          state.send.SetQuery({ query: event.currentTarget.value });
        },
      }),
      dropdown,
    );
  }),
);
