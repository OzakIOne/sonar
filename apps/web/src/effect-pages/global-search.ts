import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component } from "sigil/render";
import { Router } from "sigil/router";
import { computed, watch } from "sigil/signal";
import { libraryRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { SvgIcon, ui } from "./page-kit.ts";

const t = createTranslator("fr");

const searchIcon = ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"];

const styles = {
  form: css.class({
    position: "relative",
    display: "flex",
    alignItems: "center",
    width: "full",
    maxWidth: "560px",
  }),
  icon: css.class({
    position: "absolute",
    left: "3",
    display: "flex",
    color: "fgSubtle",
    pointerEvents: "none",
  }),
  input: css.class({
    paddingLeft: "36px",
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
  location.pathname === "/library" ? (new URLSearchParams(location.search).get("q") ?? "") : "";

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
        action: libraryRoute.href(),
        onSubmit: (event) => {
          event.preventDefault();
          const value = query().trim();
          void run(
            router.navigate(libraryRoute, { search: value.length === 0 ? {} : { q: value } }),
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
        class: `input global-search-input ${ui.input} ${styles.input}`,
        "aria-label": t("search.label"),
        placeholder: t("search.placeholder"),
        value: query,
        onInput: (event) => state.send.SetQuery({ query: event.currentTarget.value }),
      }),
    );
  }),
);
