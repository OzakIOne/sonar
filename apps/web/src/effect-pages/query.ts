import type { MessageKey } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { Router } from "sigil/router";
import { computed } from "sigil/signal";
import { loginRoute, queryRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration, formatTotalDuration, versionLabel } from "../lib/format.ts";
import { playQueue } from "../lib/player.ts";
import { isApple } from "../lib/shortcuts.ts";
import { Toasts } from "../lib/toast.ts";
import { CoverArt } from "./cover-art.ts";
import { SkeletonRows, ui } from "./page-kit.ts";
import { type ApiFailure, decodeFailure, fetchFailure, sonarKeys } from "./queries.ts";
import { QueryError, type QueryFailure, RunQuery } from "./run-query.ts";
import { SavedView as savedViewSchema } from "./schemas.ts";
import { t } from "../lib/locale.ts";

const queryFieldId = "query-page-input";
const queryErrorId = "query-page-error";
const viewNameFieldId = "query-view-name";

const submitShortcutLabel = isApple ? "⌘↩" : "Ctrl+↩";

const styles = {
  form: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  queryInput: css.class({
    flex: "1",
    minWidth: "240px",
    fontFamily: "mono",
  }),
  chips: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  chip: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
    paddingInline: "2.5",
    paddingBlock: "1",
    borderRadius: "full",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface2",
    color: "fg",
    fontSize: "xs",
    cursor: "pointer",
    coarse: { minHeight: "controlMd" },
  }),
  metaBar: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    flexWrap: "wrap",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    padding: "2",
    borderRadius: "sm",
  }),
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1",
  }),
  mono: css.class({
    fontFamily: "mono",
  }),
};

const sortKeys: Readonly<Record<string, MessageKey>> = {
  title: "rules.sort.title",
  "-title": "rules.sort.-title",
  artist: "rules.sort.artist",
  "-artist": "rules.sort.-artist",
  album: "rules.sort.album",
  "-album": "rules.sort.-album",
  addedAt: "rules.sort.addedAt",
  "-addedAt": "rules.sort.-addedAt",
  releaseDate: "rules.sort.releaseDate",
  "-releaseDate": "rules.sort.-releaseDate",
  durationMs: "rules.sort.durationMs",
  "-durationMs": "rules.sort.-durationMs",
  rating: "rules.sort.rating",
  "-rating": "rules.sort.-rating",
  playCount: "rules.sort.playCount",
  "-playCount": "rules.sort.-playCount",
};

const sortLabel = (sort: string): string => {
  const key = sortKeys[sort];
  return key === undefined ? sort : t(key);
};

const examples = [
  { query: "genre:rap-fr", label: "rules.example.rap" },
  { query: "energie>=4", label: "rules.example.energy" },
  { query: "rating>=4", label: "rules.example.loved" },
  { query: "special:untagged", label: "rules.example.untagged" },
  { query: "-genre:pop", label: "rules.example.noPop" },
  { query: "sort:-playCount", label: "rules.example.popular" },
] as const;

const defaultQuery = "sort:title";

const submittedQuery = (query: string | undefined): string => {
  const trimmed = query?.trim();
  return trimmed === undefined || trimmed.length === 0 ? defaultQuery : trimmed;
};

const urlQueryOf = (query: string): string | null => (query.length === 0 ? null : query);

const unauthorized = <Value>(result: AsyncResult.AsyncResult<Value, ApiFailure>): boolean => {
  const error = Option.getOrNull(AsyncResult.error(result));
  return error !== null && error.status === 401;
};

const totalSeconds = (items: ReadonlyArray<{ readonly durationMs: number }>): number =>
  items.reduce((sum, item) => sum + item.durationMs, 0) / 1000;

const subtitleOf = (track: {
  readonly artists: ReadonlyArray<{ readonly name: string }>;
  readonly albumTitle: string;
}): string =>
  [
    track.artists
      .map((artist) => artist.name.trim())
      .filter((name) => name.length > 0)
      .join(", "),
    track.albumTitle.trim(),
  ]
    .filter((part) => part.length > 0)
    .join(" — ");

const queryFailureOf = <Value>(
  result: AsyncResult.AsyncResult<Value, QueryFailure>,
): QueryFailure | null =>
  AsyncResult.isFailure(result) ? Option.getOrNull(AsyncResult.error(result)) : null;

export const ListViews = Query.make({
  name: "query/ListViews",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.views.list()).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(Schema.Array(savedViewSchema))(page.items).pipe(
          Effect.mapError(decodeFailure),
        ),
      ),
      Effect.map((items) => ({ items })),
    ),
  keys: () => [sonarKeys("library")],
  staleTime: 0,
});

const QueryState = Schema.Struct({
  query: Schema.String,
  submitted: Schema.String,
  syncedUrl: Schema.NullOr(Schema.String),
  viewName: Schema.String,
  savingView: Schema.Boolean,
  saveViewFailed: Schema.Boolean,
});

const makeQueryMachine = (initialQuery: string | undefined) => {
  const initial = submittedQuery(initialQuery);
  return valueMachine({
    name: "query-page",
    schema: QueryState,
    initial: {
      query: initial,
      submitted: initial,
      syncedUrl: initialQuery ?? null,
      viewName: "",
      savingView: false,
      saveViewFailed: false,
    },
    events: {
      UpdatedQuery: { query: Schema.String },
      SubmittedQuery: {},
      ClickedExample: { example: Schema.String },
      ClickedLoadView: { query: Schema.String },
      UpdatedViewName: { viewName: Schema.String },
      StartedSaveView: {},
      SucceededSaveView: {},
      FailedSaveView: {},
    },
    on: {
      UpdatedQuery: (state, { query }) => ({ ...state, query }),
      SubmittedQuery: (state) => ({
        ...state,
        submitted: state.query,
        syncedUrl: urlQueryOf(state.query),
        saveViewFailed: false,
      }),
      ClickedExample: (state, { example }) => ({
        ...state,
        query: example,
        submitted: example,
        syncedUrl: urlQueryOf(example),
        saveViewFailed: false,
      }),
      ClickedLoadView: (state, { query }) => ({
        ...state,
        query,
        submitted: query,
        syncedUrl: urlQueryOf(query),
        saveViewFailed: false,
      }),
      UpdatedViewName: (state, { viewName }) => ({
        ...state,
        viewName,
        saveViewFailed: false,
      }),
      StartedSaveView: (state) => ({ ...state, savingView: true, saveViewFailed: false }),
      SucceededSaveView: (state) => ({
        ...state,
        viewName: "",
        savingView: false,
        saveViewFailed: false,
      }),
      FailedSaveView: (state) => ({ ...state, savingView: false, saveViewFailed: true }),
    },
  });
};

export const QueryPage = component((props: { readonly query?: string | undefined }) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const toasts = yield* Toasts;
    const router = yield* Effect.serviceOption(Router);
    const run = yield* FiberSet.makeRuntime();
    const state = yield* useMachine(makeQueryMachine(props.query));

    const viewsResult = yield* ListViews.use(() => ({}));
    const result = yield* RunQuery.use(() => ({ query: state.value().submitted, limit: 100 }));

    const patchUrl = (query: string): void => {
      if (Option.isNone(router)) return;
      const value = urlQueryOf(query);
      void run(
        router.value
          .navigate(queryRoute, {
            search: value === null ? {} : { query: value },
            replace: true,
          })
          .pipe(Effect.ignore),
      );
    };

    const submitQuery = (): void => {
      const current = state.value().query;
      state.send.SubmittedQuery();
      patchUrl(current);
    };

    const pickExample = (example: string): void => {
      state.send.ClickedExample({ example });
      patchUrl(example);
    };

    const loadView = (query: string): void => {
      state.send.ClickedLoadView({ query });
      patchUrl(query);
    };

    const playAt = (index: number): void => {
      const current = result();
      if (!AsyncResult.isSuccess(current)) return;
      playQueue({ tracks: [...current.value.items], start: index });
    };

    const saveView = (): void => {
      const current = state.value();
      const name = current.viewName.trim();
      if (name.length === 0 || current.savingView) return;
      const query = current.query.trim().length > 0 ? current.query.trim() : current.submitted;
      state.send.StartedSaveView();
      void run(
        Effect.tryPromise(() => api.views.create({ name, query })).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.SucceededSaveView();
                yield* reactivity.invalidate([sonarKeys("library")]);
                yield* toasts.show({ message: t("rules.page.viewSaved"), tone: "success" });
              }),
            onFailure: () =>
              Effect.sync(() => {
                state.send.FailedSaveView();
              }),
          }),
        ),
      );
    };

    const removeView = (viewId: string): void => {
      void run(
        Effect.tryPromise(() => api.views.remove(viewId)).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                yield* reactivity.invalidate([sonarKeys("library")]);
                yield* toasts.show({ message: t("rules.page.viewRemoved"), tone: "neutral" });
              }),
            onFailure: () => toasts.show({ message: t("rules.page.removeFailed"), tone: "danger" }),
          }),
        ),
      );
    };

    const views = computed(() => {
      const current = viewsResult();
      return AsyncResult.isSuccess(current) ? current.value.items : [];
    });
    const signedOut = computed(() => unauthorized(viewsResult()));
    const failure = computed(() => queryFailureOf(result()));

    const head = h.header(
      { class: `page-head ${ui.pageHead}` },
      h.div(
        h.h1({ class: ui.pageTitle }, t("rules.page.title")),
        h.p(
          { class: ui.pageMeta },
          t("rules.page.subtitle"),
          h.code(
            { class: `mono query-subtitle-example ${styles.mono}` },
            t("rules.page.subtitleExample"),
          ),
        ),
        h.p({ class: `query-precedence ${ui.muted}` }, t("rules.page.precedence")),
      ),
    );

    const queryForm = h.form(
      {
        class: `query query-form ${styles.form}`,
        onSubmit: (event) => {
          event.preventDefault();
          submitQuery();
        },
      },
      h.label({ class: "visually-hidden", for: queryFieldId }, t("rules.page.input")),
      h.el("input", {
        id: queryFieldId,
        class: `input mono ${ui.input} ${styles.queryInput}`,
        autocomplete: "off",
        spellcheck: false,
        autocapitalize: "off",
        "aria-invalid": () => (failure() === null ? undefined : "true"),
        "aria-describedby": () => (failure() === null ? undefined : queryErrorId),
        value: () => state.value().query,
        onInput: (event: Event & { readonly currentTarget: HTMLInputElement }) => {
          state.send.UpdatedQuery({ query: event.currentTarget.value });
        },
        onKeyDown: (event: KeyboardEvent) => {
          if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
            event.preventDefault();
            submitQuery();
          }
        },
      }),
      h.button(
        { type: "submit", class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}` },
        t("rules.page.run"),
      ),
      h.kbd({ class: "kbd query-shortcut", "aria-hidden": "true" }, submitShortcutLabel),
    );

    const exampleChips = h.div(
      { class: `chips query-examples ${styles.chips}`, "aria-label": t("rules.page.examples") },
      ...examples.map((example) =>
        h.button(
          {
            type: "button",
            class: `chip ${styles.chip}`,
            "aria-pressed": () =>
              state.value().submitted.trim() === example.query ? "true" : "false",
            title: example.query,
            onClick: () => pickExample(example.query),
          },
          t(example.label),
        ),
      ),
    );

    const resultsView = () => {
      const current = result();
      return AsyncResult.match(current, {
        onInitial: () => h.div({ "aria-busy": "true" }, SkeletonRows(6)),
        onFailure: () => null,
        onSuccess: ({ value }) =>
          value.items.length === 0
            ? h.div({ class: `empty-state ${ui.emptyState}` }, h.strong(t("rules.page.noResults")))
            : h.div(
                { class: `query-results ${ui.section}` },
                h.div(
                  { class: `query-meta ${styles.metaBar}` },
                  h.p(
                    { class: `query-meta-summary ${ui.muted}` },
                    [
                      countLabel({ count: value.total, noun: "tracks" }),
                      value.items.length >= value.total
                        ? formatTotalDuration(totalSeconds(value.items))
                        : null,
                      t("rules.page.sortedBy", { sort: sortLabel(value.sort) }),
                    ]
                      .filter((part) => part !== null)
                      .join(" · "),
                  ),
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                      onClick: () => playAt(0),
                    },
                    t("rules.page.playAll"),
                  ),
                ),
                h.div(
                  { class: `playlist-rows ${ui.stack}` },
                  ...value.items.map((track, position) => {
                    const subtitle = subtitleOf(track);
                    return h.div(
                      { class: `row playlist-row ${styles.row}` },
                      h.button(
                        {
                          type: "button",
                          class: "playlist-row-cover",
                          "aria-label": t("rules.page.play", { title: track.title }),
                          onClick: () => playAt(position),
                        },
                        CoverArt({
                          kind: "album",
                          id: track.albumId,
                          coverId: track.coverId,
                          title: track.albumTitle,
                          size: "sm",
                        }),
                      ),
                      h.div(
                        { class: `title ${styles.titleCol}` },
                        h.span({ class: ui.truncate, title: track.title }, track.title),
                        subtitle.length > 0
                          ? h.small(
                              { class: `${ui.muted} ${ui.truncate}`, title: subtitle },
                              subtitle,
                            )
                          : null,
                      ),
                      track.version !== undefined &&
                        track.version !== null &&
                        track.version !== "original"
                        ? h.span(
                            { class: `chip ${ui.badge}`, "data-kind": "gen" },
                            versionLabel(track.version),
                          )
                        : null,
                      h.span(
                        { class: `playlist-row-duration mono ${styles.mono} ${ui.muted}` },
                        formatDuration(track.durationMs / 1000),
                      ),
                    );
                  }),
                ),
              ),
      });
    };

    const viewsSection = h.section(
      { class: `query-views ${ui.section}` },
      h.h2({ class: ui.sectionTitle }, t("rules.page.views")),
      h.form(
        {
          class: `inline-form query-save-view ${styles.form}`,
          onSubmit: (event) => {
            event.preventDefault();
            saveView();
          },
        },
        h.label({ class: "visually-hidden", for: viewNameFieldId }, t("rules.page.viewName")),
        h.input({
          id: viewNameFieldId,
          class: `input ${ui.input}`,
          placeholder: t("rules.page.viewName"),
          autocomplete: "off",
          "aria-invalid": () => (state.value().saveViewFailed ? "true" : undefined),
          value: () => state.value().viewName,
          onInput: (event) => {
            state.send.UpdatedViewName({ viewName: event.currentTarget.value });
          },
        }),
        h.button(
          {
            type: "submit",
            class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
            disabled: () => state.value().savingView || state.value().viewName.trim().length === 0,
          },
          t("rules.page.saveView"),
        ),
      ),
      Show({
        when: () => state.value().saveViewFailed,
        children: h.p(
          { class: `field-error ${ui.error}`, role: "alert" },
          t("rules.page.saveFailed"),
        ),
      }),
      Show({
        when: () => views().length > 0,
        fallback: h.div(
          { class: `empty-state query-views-empty ${ui.emptyState}` },
          h.p(t("rules.page.viewsEmpty")),
        ),
        children: h.div(
          { class: `query-view-list ${ui.stack}` },
          For({
            each: views,
            key: (view) => view.id,
            children: (view) =>
              h.div(
                { class: `row query-view-row ${styles.row}` },
                h.div(
                  { class: `title ${styles.titleCol}` },
                  h.span(view.name),
                  h.small({ class: `mono ${styles.mono} ${ui.muted}` }, view.query),
                ),
                h.div(
                  { class: `query-view-actions ${ui.row}` },
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                      onClick: () => loadView(view.query),
                    },
                    t("rules.page.openView"),
                  ),
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                      onClick: () => removeView(view.id),
                    },
                    t("rules.page.removeView"),
                  ),
                ),
              ),
          }),
        ),
      }),
    );

    return h.section(
      { class: `query-page ${ui.page}` },
      head,
      Show({
        when: () => !signedOut(),
        fallback: h.div(
          { class: `empty-state ${ui.emptyState}` },
          h.strong(t("rules.page.signIn")),
          h.a(
            { href: loginRoute.href(), class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}` },
            t("auth.signIn"),
          ),
        ),
        children: h.div(
          { class: ui.section },
          queryForm,
          Show({
            when: failure,
            children: (currentFailure) =>
              QueryError({
                failure: currentFailure(),
                text: state.value().submitted,
                id: queryErrorId,
              }),
          }),
          exampleChips,
          resultsView,
          viewsSection,
        ),
      }),
    );
  }),
);
