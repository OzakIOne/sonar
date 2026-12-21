import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component } from "sigil/render";
import { Router } from "sigil/router";
import { computed, watch } from "sigil/signal";
import { searchRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { SvgIcon } from "./page-kit.ts";

const t = createTranslator("fr");

const searchIcon = ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"];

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
};

const searchMachine = valueMachine({
  name: "global-search",
  schema: Schema.Struct({ query: Schema.String }),
  initial: { query: "" },
  events: {
    SetQuery: { query: Schema.String },
    SyncFromRoute: { query: Schema.String },
  },
  on: {
    SetQuery: (state, { query }) => ({ ...state, query }),
    SyncFromRoute: (_state, { query }) => ({ query }),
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

    watch(() => {
      state.send.SyncFromRoute({ query: routeQuery() });
    });

    return h.form(
      {
        class: `global-search ${styles.form}`,
        role: "search",
        "aria-label": t("search.label"),
        method: "get",
        action: searchRoute.href(),
        onSubmit: (event) => {
          event.preventDefault();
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
        class: `input global-search-input ${styles.input}`,
        "aria-label": t("search.label"),
        placeholder: t("search.navbar.placeholder"),
        value: query,
        onInput: (event) => state.send.SetQuery({ query: event.currentTarget.value }),
      }),
    );
  }),
);
