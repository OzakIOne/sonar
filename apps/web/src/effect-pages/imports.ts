import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ApiFailure, ImportReports, apiFailure, importsLayer } from "./queries.ts";

const POLL_INTERVAL_MS = 300;
const POLL_ATTEMPTS = 100;

const errorText = (error: ApiFailure): string =>
  error.status === 0 ? "Import impossible" : `${error.code} — ${error.detail}`;

const isTerminal = (status: string): boolean => status === "succeeded" || status === "failed";

export const ImportsPageMessage = UiSchema.TaggedEnum({
  UpdatedPath: { path: Schema.String },
  SubmittedImport: {},
  CompletedStartImport: { importId: Schema.String },
  FailedStartImport: { message: Schema.String },
  CompletedWatchImport: { status: Schema.String },
  FailedWatchImport: { message: Schema.String },
});

export class StartImport extends Command.Service<StartImport>()("sonar/web/StartImport", {
  args: { takeoutPath: Schema.String },
  success: ImportsPageMessage,
  invalidates: () => [ImportReports.entry({})],
}) {
  static readonly layer = this.toLayer(({ takeoutPath }) =>
    Effect.tryPromise({
      try: () => api.importApi.ytmusic({ takeoutPath }),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: (accepted) =>
          ImportsPageMessage.CompletedStartImport({ importId: accepted.importId }),
        onFailure: (error) => ImportsPageMessage.FailedStartImport({ message: errorText(error) }),
      }),
    ),
  );
}

export class WatchImport extends Command.Service<WatchImport>()("sonar/web/WatchImport", {
  args: { importId: Schema.String },
  success: ImportsPageMessage,
  invalidates: () => [ImportReports.entry({})],
}) {
  static readonly layer = this.toLayer(
    Effect.sync(() => {
      const read = ({ importId }: { readonly importId: string }) =>
        Effect.tryPromise({
          try: () => api.importApi.get(importId),
          catch: apiFailure,
        });
      return (args) =>
        Effect.gen(function* () {
          for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
            const report = yield* read(args).pipe(Effect.orDie);
            if (isTerminal(report.status)) {
              return ImportsPageMessage.CompletedWatchImport({ status: report.status });
            }
            yield* Effect.sleep(POLL_INTERVAL_MS);
          }
          return ImportsPageMessage.CompletedWatchImport({ status: "running" });
        });
    }),
  );
}

const ImportsPageDef = Html.component({
  name: "ImportsPage",
  restore: false,
  model: Schema.Struct({
    path: Schema.String,
    message: Schema.String,
    notice: Schema.String,
  }),
  message: ImportsPageMessage,
  queries: { reports: { query: ImportReports, args: () => ({}) } },
});

const ImportsPageNoDeps = ImportsPageDef.make({
  init: () => ({ path: "", message: "", notice: "" }),
  update: {
    UpdatedPath: ($, { path }) => $.evolve({ path }),
    SubmittedImport: ($) =>
      $.model.path.trim().length === 0
        ? $.evolve({ message: "", notice: "" })
        : $.evolve({ message: "", notice: "" }).run(
            StartImport.make({ takeoutPath: $.model.path.trim() }),
          ),
    CompletedStartImport: ($, { importId }) =>
      $.evolve({ notice: `Import démarré : ${importId.slice(0, 8)}…` }).run(
        WatchImport.make({ importId }),
      ),
    FailedStartImport: ($, { message }) => $.evolve({ message, notice: "" }),
    CompletedWatchImport: ($, { status }) => $.evolve({ notice: `Import ${status}.` }),
    FailedWatchImport: ($, { message }) => $.evolve({ message }),
  },
  view: (h, model) =>
    h.section(
      h.h1("Imports"),
      h.p
        .class("sub")
        .children(
          "YouTube Music via export JSON : rien n'est acquis automatiquement, les non-résolus restent dans le rapport.",
        ),
      model.message.length > 0 && h.p.class("error").children(model.message),
      model.notice.length > 0 && h.p.class("muted").children(model.notice),
      h.form
        .class("panel inline-form")
        .on("submit", ImportsPageMessage.SubmittedImport())
        .children(
          h.input
            .attrs({
              placeholder: "/chemin/vers/ytmusic-export.json",
              "aria-label": "Chemin de l'export",
            })
            .value(model.path)
            .on("input", ({ value }) => ImportsPageMessage.UpdatedPath({ path: value })),
          h.button.attr("type", "submit").class("primary").children("Importer"),
        ),
      h.div.class("panel").children(
        AsyncResult.match(h.queries.reports, {
          onInitial: () => h.p.class("muted").children("Chargement des imports…"),
          onFailure: () => h.p.class("error").children("Imports indisponibles"),
          onSuccess: ({ value }) =>
            value.items.length === 0
              ? h.p.class("muted").children("Aucun import.")
              : value.items.map((report) =>
                  h.div
                    .class("row")
                    .key(report.id)
                    .children(
                      h.span
                        .class("chip")
                        .attr("data-kind", report.status === "succeeded" ? "gen" : "ctx")
                        .children(report.status),
                      h.div
                        .class("title")
                        .children(
                          h.span(report.source),
                          h.small(
                            `${report.stats.playlists} playlists · ${report.stats.tracks} pistes · ${report.stats.resolved} résolues · ${report.stats.skipped} ignorées · ${(report.unresolved ?? []).length} non résolues`,
                          ),
                        ),
                    ),
                ),
        }),
      ),
    ),
});

export const ImportsPage = ImportsPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(importsLayer, StartImport.layer, WatchImport.layer)),
);
