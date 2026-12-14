import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, plural } from "../lib/format.ts";
import { showToast } from "../lib/toast.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { type ApiFailure, ImportReportsQuery, fetchFailure, sonarKeys } from "./queries.ts";
import type { ImportList } from "./schemas.ts";

const t = createTranslator("fr");

const styles = {
  form: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  steps: css.class({
    margin: "0",
    paddingLeft: "5",
    display: "flex",
    flexDirection: "column",
    gap: "1",
    color: "fgMuted",
    fontSize: "sm",
  }),
  inlineForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    paddingBlock: "2",
  }),
  title: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  }),
};

const errorMessage = (error: ApiFailure): string => {
  if (error.code === "import_path_forbidden") return t("imports.error.outside");
  if (error.code === "import_source_missing") return t("imports.error.missing");
  return t("imports.error.generic");
};

const statusKeys: Readonly<Record<"queued" | "running" | "succeeded" | "failed", MessageKey>> = {
  queued: "imports.status.queued",
  running: "imports.status.running",
  succeeded: "imports.status.succeeded",
  failed: "imports.status.failed",
};

const isImportStatus = (value: string): value is keyof typeof statusKeys =>
  Object.hasOwn(statusKeys, value);

const statusLabel = (status: string): string =>
  isImportStatus(status) ? t(statusKeys[status]) : status;

const sourceLabel = (source: string): string =>
  source === "ytmusic" ? t("imports.source.ytmusic") : source;

const reportSummary = (report: Schema.Schema.Type<typeof ImportList>["items"][number]) => {
  const unresolvedCount = (report.unresolved ?? []).length;
  return [
    report.stats.playlists > 0
      ? countLabel({ count: report.stats.playlists, noun: "playlists" })
      : undefined,
    report.stats.tracks > 0
      ? countLabel({ count: report.stats.tracks, noun: "tracks" })
      : undefined,
    report.stats.resolved > 0
      ? plural({
          count: report.stats.resolved,
          one: "imports.resolved.one",
          other: "imports.resolved.other",
        })
      : undefined,
    unresolvedCount > 0
      ? plural({
          count: unresolvedCount,
          one: "imports.unresolved.one",
          other: "imports.unresolved.other",
        })
      : undefined,
  ]
    .filter((part) => part !== undefined)
    .join(" · ");
};

const ImportsState = State({
  Idle: {
    path: Schema.String,
    error: Schema.String,
    fieldError: Schema.String,
  },
  Starting: {
    path: Schema.String,
    takeoutPath: Schema.String,
  },
  Watching: {
    path: Schema.String,
    importId: Schema.String,
  },
});

const ImportsEvent = Event({
  UpdatedPath: { path: Schema.String },
  Submitted: {},
  $Started: { importId: Schema.String },
  $FailedStart: { message: Schema.String },
  $Watched: {},
  $FailedWatch: { message: Schema.String },
});

const importsMachine = Machine.make({
  name: "imports-form",
  state: ImportsState,
  event: ImportsEvent,
  initial: () => ImportsState.Idle({ path: "", error: "", fieldError: "" }),
})
  .on(ImportsState.Idle, ImportsEvent.UpdatedPath, ({ event }) =>
    ImportsState.Idle({ path: event.path, error: "", fieldError: "" }),
  )
  .on(ImportsState.Watching, ImportsEvent.UpdatedPath, ({ state, event }) =>
    ImportsState.Watching({ ...state, path: event.path }),
  )
  .on(ImportsState.Idle, ImportsEvent.Submitted, ({ state }) => {
    const trimmed = state.path.trim();
    if (trimmed.length === 0) {
      return ImportsState.Idle({
        path: state.path,
        error: "",
        fieldError: t("imports.path.required"),
      });
    }
    return ImportsState.Starting({ path: state.path, takeoutPath: trimmed });
  })
  .task(
    ImportsState.Starting,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const accepted = yield* fetchFailure(() =>
          api.importApi.ytmusic({ takeoutPath: state.takeoutPath }),
        );
        yield* reactivity.invalidate([sonarKeys("imports")]);
        yield* showToast({ message: t("imports.started"), tone: "neutral" });
        return accepted.importId;
      }),
    {
      onSuccess: (importId) => ImportsEvent.$Started({ importId }),
      onFailure: (error) => ImportsEvent.$FailedStart({ message: errorMessage(error) }),
    },
  )
  .on(ImportsState.Starting, ImportsEvent.$Started, ({ event }) =>
    ImportsState.Watching({ path: "", importId: event.importId }),
  )
  .on(ImportsState.Starting, ImportsEvent.$FailedStart, ({ state, event }) =>
    ImportsState.Idle({ path: state.path, error: event.message, fieldError: "" }),
  )
  .task(
    ImportsState.Watching,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const report = yield* fetchFailure(() => api.importApi.get(state.importId));
        yield* reactivity.invalidate([sonarKeys("imports")]);
        if (report.status === "succeeded") {
          yield* showToast({ message: t("imports.finished"), tone: "success" });
        } else if (report.status === "failed") {
          yield* showToast({ message: t("imports.failed"), tone: "danger" });
        }
      }),
    {
      onSuccess: () => ImportsEvent.$Watched,
      onFailure: (error) => ImportsEvent.$FailedWatch({ message: errorMessage(error) }),
    },
  )
  .on(ImportsState.Watching, ImportsEvent.$Watched, ({ state }) =>
    ImportsState.Idle({ path: state.path, error: "", fieldError: "" }),
  )
  .on(ImportsState.Watching, ImportsEvent.$FailedWatch, ({ state, event }) =>
    ImportsState.Idle({ path: state.path, error: event.message, fieldError: "" }),
  );

export const ImportsPage = component(() =>
  Effect.gen(function* () {
    const reports = yield* ImportReportsQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const form = yield* useMachine(importsMachine);

    const path = form.select((state) => state.path);
    const fieldError = form.select((state) => (state._tag === "Idle" ? state.fieldError : ""));
    const error = form.select((state) => (state._tag === "Idle" ? state.error : ""));
    const starting = computed(() => form.matches("Starting"));

    const retry = () => {
      void run(reactivity.invalidate([sonarKeys("imports")]));
    };

    return h.section(
      { class: ui.page },
      PageHead({ title: t("imports.title"), meta: t("imports.intro") }),
      h.form(
        {
          class: `panel imports-form ${ui.card} ${styles.form}`,
          novalidate: true,
          onSubmit: (event) => {
            event.preventDefault();
            form.send.Submitted();
          },
        },
        h.h2({ class: ui.sectionTitle }, t("imports.how.title")),
        h.ol(
          { class: `imports-steps ${styles.steps}` },
          h.li(t("imports.how.step1")),
          h.li(t("imports.how.step2")),
          h.li(t("imports.how.step3")),
        ),
        h.div(
          { class: `inline-form ${styles.inlineForm}` },
          h.input({
            class: `input ${ui.input}`,
            placeholder: t("imports.path.placeholder"),
            "aria-label": t("imports.path.label"),
            "aria-invalid": () => (fieldError().length > 0 ? "true" : undefined),
            value: path,
            onInput: (event) => form.send.UpdatedPath({ path: event.currentTarget.value }),
          }),
          h.button(
            {
              type: "submit",
              class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
              disabled: starting,
            },
            t("imports.submit"),
          ),
        ),
        Show({
          when: () => fieldError().length > 0,
          children: () => h.p({ class: `field-error ${ui.error}` }, fieldError),
        }),
        Show({
          when: () => error().length > 0,
          children: () => h.p({ class: `error ${ui.error}`, role: "alert" }, error),
        }),
      ),
      h.div({ class: "section-head" }, h.h2({ class: ui.sectionTitle }, t("imports.history"))),
      () =>
        AsyncResult.match(reports(), {
          onInitial: () => SkeletonRows(4),
          onFailure: () =>
            LoadError({
              message: t("imports.loadFailed"),
              onRetry: retry,
            }),
          onSuccess: ({ value }) =>
            value.items.length === 0
              ? EmptyState({ text: t("imports.empty") })
              : h.div(
                  { class: `panel ${ui.card} ${ui.stack}` },
                  ...value.items.map((report) => {
                    const summary = reportSummary(report);
                    return h.div(
                      { class: `row ${styles.row}` },
                      h.span(
                        {
                          class: `chip ${ui.badge}`,
                          "data-kind": report.status === "succeeded" ? "gen" : "ctx",
                        },
                        statusLabel(report.status),
                      ),
                      h.div(
                        { class: `title ${styles.title}` },
                        h.span(sourceLabel(report.source)),
                        summary.length > 0 ? h.small({ class: ui.muted }, summary) : null,
                      ),
                    );
                  }),
                ),
        }),
    );
  }),
);
