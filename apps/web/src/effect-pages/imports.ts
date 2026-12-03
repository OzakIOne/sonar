import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { countLabel, plural } from "../lib/format.ts";
import { ShowToast } from "../lib/toast.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { ApiFailure, ImportReports, apiFailure, importsLayer } from "./queries.ts";

const t = createTranslator("fr");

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

const ImportsPageMessage = UiSchema.TaggedEnum({
  UpdatedPath: { path: Schema.String },
  SubmittedImport: {},
  ClickedRetry: {},
  CompletedStartImport: { importId: Schema.String },
  FailedStartImport: { message: Schema.String },
  CompletedWatchImport: { status: Schema.String },
  FailedWatchImport: { message: Schema.String },
});

class StartImport extends Command.Service<StartImport>()("sonar/web/StartImport", {
  args: { takeoutPath: Schema.String },
  success: ImportsPageMessage,
  invalidates: () => [ImportReports.entry({})],
  mode: "queue",
}) {
  static readonly layer = this.toLayer(({ takeoutPath }) =>
    Effect.tryPromise({
      try: () => api.importApi.ytmusic({ takeoutPath }),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: (accepted) =>
          ImportsPageMessage.CompletedStartImport({ importId: accepted.importId }),
        onFailure: (error) =>
          ImportsPageMessage.FailedStartImport({ message: errorMessage(error) }),
      }),
    ),
  );
}

class WatchImport extends Command.Service<WatchImport>()("sonar/web/WatchImport", {
  args: { importId: Schema.String },
  success: ImportsPageMessage,
  invalidates: () => [ImportReports.entry({})],
}) {
  static readonly layer = this.toLayer(({ importId }) =>
    Effect.tryPromise({
      try: () => api.importApi.get(importId),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: (report) => ImportsPageMessage.CompletedWatchImport({ status: report.status }),
        onFailure: (error) =>
          ImportsPageMessage.FailedWatchImport({ message: errorMessage(error) }),
      }),
    ),
  );
}

class RetryImports extends Command.Service<RetryImports>()("sonar/web/RetryImports", {
  args: {},
  invalidates: () => [ImportReports.entry({})],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const ImportsPageDef = Html.component({
  name: "ImportsPage",
  model: Schema.Struct({
    path: Schema.String,
    error: Schema.String,
    fieldError: Schema.String,
  }),
  message: ImportsPageMessage,
  queries: { reports: { query: ImportReports, args: () => ({}) } },
});

const reportSummary = (
  report: Schema.Schema.Type<typeof ImportReports.success>["items"][number],
) => {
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

const ImportsPageNoDeps = ImportsPageDef.make({
  init: () => ({ path: "", error: "", fieldError: "" }),
  update: {
    UpdatedPath: ($, { path }) => $.evolve({ path, fieldError: "", error: "" }),
    SubmittedImport: ($) => {
      const trimmed = $.model.path.trim();
      if (trimmed.length === 0) {
        return $.evolve({ fieldError: t("imports.path.required"), error: "" });
      }
      return $.evolve({ fieldError: "", error: "" }).run(
        StartImport.make({ takeoutPath: trimmed }),
      );
    },
    ClickedRetry: ($) => $.run(RetryImports.make({})),
    CompletedStartImport: ($, { importId }) =>
      $.evolve({ path: "" }).run(
        ShowToast.make({ message: t("imports.started"), tone: "neutral" }),
        WatchImport.make({ importId }),
      ),
    FailedStartImport: ($, { message }) => $.evolve({ error: message }),
    CompletedWatchImport: ($, { status }) =>
      status === "succeeded"
        ? $.run(ShowToast.make({ message: t("imports.finished"), tone: "success" }))
        : status === "failed"
          ? $.run(ShowToast.make({ message: t("imports.failed"), tone: "danger" }))
          : $.model,
    FailedWatchImport: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) =>
    h.section(
      PageHead(h, { title: t("imports.title"), meta: t("imports.intro") }),
      h.form
        .class("panel imports-form")
        .attr("novalidate", "")
        .on("submit", ImportsPageMessage.SubmittedImport())
        .children(
          h.h2(t("imports.how.title")),
          h.ol
            .class("imports-steps")
            .children(
              h.li(t("imports.how.step1")),
              h.li(t("imports.how.step2")),
              h.li(t("imports.how.step3")),
            ),
          h.div.class("inline-form").children(
            h.input
              .class("input")
              .attrs({
                placeholder: t("imports.path.placeholder"),
                "aria-label": t("imports.path.label"),
                "aria-invalid": model.fieldError.length > 0 ? "true" : undefined,
              })
              .value(model.path)
              .on("input", ({ value }) => ImportsPageMessage.UpdatedPath({ path: value })),
            h.button
              .attr("type", "submit")
              .class("btn btn-primary")
              .disabled(h.isRunning(StartImport))
              .children(t("imports.submit")),
          ),
          model.fieldError.length > 0 && h.p.class("field-error").children(model.fieldError),
          model.error.length > 0 && h.p.class("error").attr("role", "alert").children(model.error),
        ),
      h.div.class("section-head").children(h.h2(t("imports.history"))),
      AsyncResult.match(h.queries.reports, {
        onInitial: () => SkeletonRows(h, 4),
        onFailure: () =>
          LoadError(h, {
            message: t("imports.loadFailed"),
            retry: ImportsPageMessage.ClickedRetry(),
          }),
        onSuccess: ({ value }) =>
          value.items.length === 0
            ? EmptyState(h, { text: t("imports.empty") })
            : h.div.class("panel").children(
                value.items.map((report) => {
                  const summary = reportSummary(report);
                  return h.div
                    .class("row")
                    .key(report.id)
                    .children(
                      h.span
                        .class("chip")
                        .attr("data-kind", report.status === "succeeded" ? "gen" : "ctx")
                        .children(statusLabel(report.status)),
                      h.div
                        .class("title")
                        .children(
                          h.span(sourceLabel(report.source)),
                          summary.length > 0 && h.small(summary),
                        ),
                    );
                }),
              ),
      }),
    ),
});

export const ImportsPage = ImportsPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(importsLayer, StartImport.layer, WatchImport.layer, RetryImports.layer),
  ),
);
