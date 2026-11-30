import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";

const DiscoverResultSchema = Schema.Struct({
  provider: Schema.String,
  providerId: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  album: Schema.NullOr(Schema.String),
  durationMs: Schema.Number,
  isrc: Schema.NullOr(Schema.String),
  year: Schema.NullOr(Schema.Number),
  coverUrl: Schema.NullOr(Schema.String),
  qualityHint: Schema.NullOr(Schema.String),
});

const AcquisitionRequestSchema = Schema.Struct({
  id: Schema.String,
  requestedBy: Schema.String,
  provider: Schema.String,
  providerId: Schema.String,
  query: Schema.NullOr(Schema.String),
  title: Schema.NullOr(Schema.String),
  artist: Schema.NullOr(Schema.String),
  album: Schema.NullOr(Schema.String),
  status: Schema.String,
  progress: Schema.Number,
  jobId: Schema.NullOr(Schema.String),
  trackId: Schema.NullOr(Schema.String),
  errorCode: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});

type AcquisitionRequest = typeof AcquisitionRequestSchema.Type;

const isSettledAcquisition = (status: string): boolean =>
  status === "done" || status === "failed" || status === "canceled";

const statusLabels: Readonly<Record<string, string>> = {
  queued: "en file",
  resolving: "résolution",
  downloading: "téléchargement",
  importing: "import",
  done: "terminé",
  failed: "échec",
  canceled: "annulé",
};

const secondsOf = (milliseconds: number): string => `${Math.round(milliseconds / 1000)}s`;

const crashText = (error: unknown): string =>
  error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Erreur inattendue";

export class SearchDiscover extends Query.Service<SearchDiscover>()("catalogue/SearchDiscover", {
  args: { q: Schema.String },
  success: Schema.Struct({ items: Schema.Array(DiscoverResultSchema) }),
  staleTime: "30 seconds",
}) {
  static readonly layer = this.toLayer(({ q }) =>
    Effect.promise(() => api.discovery.search({ q, limit: 25 })).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(Schema.Array(DiscoverResultSchema))(page.items),
      ),
      Effect.map((items) => ({ items })),
      Effect.orDie,
    ),
  );
}

export class ListAcquisitions extends Query.Service<ListAcquisitions>()(
  "catalogue/ListAcquisitions",
  {
    args: {},
    success: Schema.Struct({ items: Schema.Array(AcquisitionRequestSchema) }),
    staleTime: "5 seconds",
    refetchInterval: (result) =>
      result._tag === "Success" &&
      result.value.items.some((item) => !isSettledAcquisition(item.status))
        ? "500 millis"
        : undefined,
    persist: true,
  },
) {
  static readonly layer = this.toLayer(() =>
    Effect.promise(() => api.acquisition.list({ limit: 20 })).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(Schema.Array(AcquisitionRequestSchema))(page.items),
      ),
      Effect.map((items) => ({ items })),
      Effect.orDie,
    ),
  );
}

export const DiscoverPageMessage = UiSchema.TaggedEnum({
  UpdatedQuery: { query: Schema.String },
  SubmittedSearch: {},
  ClickedAcquire: { providerId: Schema.String },
  SucceededCreateRequest: {
    requestId: Schema.optional(Schema.String),
    trackId: Schema.optional(Schema.String),
    errorCode: Schema.optional(Schema.String),
  },
  FailedCreateRequest: { message: Schema.String },
  SucceededPollRequest: {
    id: Schema.String,
    status: Schema.String,
    errorCode: Schema.NullOr(Schema.String),
  },
  FailedPollRequest: { message: Schema.String },
  CompletedAcquisition: { id: Schema.String },
  TimedOutAcquisition: {},
  FailedSearch: { message: Schema.String },
});

export const DiscoverPageModel = Schema.Struct({
  query: Schema.String,
  submitted: Schema.String,
  busy: Schema.String,
  message: Schema.String,
  requests: Schema.Array(AcquisitionRequestSchema),
});

export class AcquireTrack extends Command.Service<AcquireTrack>()("catalogue/AcquireTrack", {
  args: { provider: Schema.String, providerId: Schema.String },
  success: DiscoverPageMessage,
  mode: "switch",
  invalidates: () => [ListAcquisitions.entry({})],
}) {
  static readonly layer = this.toLayer(({ provider, providerId }) =>
    Effect.promise(() => api.acquisition.create({ provider, providerId })).pipe(
      Effect.match({
        onSuccess: (outcome) => {
          if (outcome.errorCode === "duplicate" && outcome.trackId !== undefined) {
            return DiscoverPageMessage.SucceededCreateRequest({
              trackId: outcome.trackId,
              errorCode: outcome.errorCode,
            });
          }
          if (outcome.requestId === undefined) {
            return DiscoverPageMessage.FailedCreateRequest({
              message: "Demande acceptée sans identifiant de suivi.",
            });
          }
          return DiscoverPageMessage.SucceededCreateRequest({ requestId: outcome.requestId });
        },
        onFailure: (error) =>
          DiscoverPageMessage.FailedCreateRequest({ message: crashText(error) }),
      }),
    ),
  );
}

const settledStatus = (
  items: ReadonlyArray<AcquisitionRequest>,
  id: string,
): { readonly status: string; readonly errorCode: string | null } | undefined => {
  const request = items.find((item) => item.id === id);
  if (request === undefined || !terminal(request.status)) return undefined;
  return { status: request.status, errorCode: request.errorCode };
};

const terminal = (status: string): boolean =>
  status === "done" || status === "failed" || status === "canceled";

export class PollAcquisition extends Command.Service<PollAcquisition>()(
  "catalogue/PollAcquisition",
  {
    args: { id: Schema.String },
    success: DiscoverPageMessage,
    mode: "switch",
  },
) {
  static readonly layer = this.toLayer(({ id }) =>
    Effect.gen(function* () {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const request = yield* Effect.promise(() => api.acquisition.get(id));
        if (terminal(request.status)) {
          return DiscoverPageMessage.SucceededPollRequest({
            id: request.id,
            status: request.status,
            errorCode: request.errorCode,
          });
        }
        yield* Effect.sleep("500 millis");
      }
      return DiscoverPageMessage.TimedOutAcquisition();
    }).pipe(
      Effect.match({
        onSuccess: (message) => message,
        onFailure: (error) => DiscoverPageMessage.FailedPollRequest({ message: crashText(error) }),
      }),
    ),
  );
}

const requestsOf = (
  result: AsyncResult.AsyncResult<{ readonly items: ReadonlyArray<AcquisitionRequest> }, never>,
) => (AsyncResult.isSuccess(result) ? result.value.items : []);

const DiscoverPageNoDeps = Html.component({
  name: "DiscoverPage",
  restore: (model) => ({ ...model, busy: "", message: "", requests: [] }),
  model: DiscoverPageModel,
  message: DiscoverPageMessage,
  queries: {
    results: {
      query: SearchDiscover,
      debounce: "0 millis",
      args: ({ model }) => ({ q: model.submitted }),
    },
    requests: { query: ListAcquisitions, args: () => ({}) },
  },
}).make({
  init: () => ({ query: "", submitted: "", busy: "", message: "", requests: [] }),
  update: {
    UpdatedQuery: ($, { query }) => $.evolve({ query }),
    SubmittedSearch: ($) =>
      $.evolve({ query: $.model.query, submitted: $.model.query, message: "" }),
    ClickedAcquire: ($, { providerId }) => {
      const result = (
        AsyncResult.isSuccess($.queries.results) ? $.queries.results.value.items : []
      ).find((item) => item.providerId === providerId);
      if (result === undefined) return $.model;
      return $.evolve({ busy: providerId, message: "" }).run(
        AcquireTrack.make({ provider: result.provider, providerId: result.providerId }),
      );
    },
    SucceededCreateRequest: ($, outcome) => {
      if (outcome.errorCode === "duplicate" && outcome.trackId !== undefined) {
        return $.evolve({
          busy: "",
          message: `Déjà possédée : ${outcome.trackId.slice(0, 8)}… (aucun téléchargement).`,
        });
      }
      if (outcome.requestId === undefined) {
        return $.evolve({ busy: "", message: "Demande acceptée sans identifiant de suivi." });
      }
      const poll = $.run(PollAcquisition.make({ id: outcome.requestId }));
      const settled = settledStatus(requestsOf($.queries.requests), outcome.requestId);
      if (settled === undefined) return poll.evolve({ busy: outcome.requestId, message: "" });
      return poll.evolve({
        busy: "",
        message:
          settled.status === "done"
            ? "Piste importée dans la bibliothèque."
            : `Acquisition ${settled.status} : ${settled.errorCode ?? "sans code"}`,
      });
    },
    FailedCreateRequest: ($, { message }) => $.evolve({ busy: "", message }),
    SucceededPollRequest: ($, { id, status, errorCode }) => {
      const request = requestsOf($.queries.requests).find((item) => item.id === id);
      return $.evolve({
        busy: "",
        message:
          status === "done"
            ? "Piste importée dans la bibliothèque."
            : `Acquisition ${status}${errorCode === null ? "" : ` : ${errorCode}`}`,
        requests:
          request === undefined
            ? $.model.requests
            : [request, ...$.model.requests.filter((item) => item.id !== id)],
      });
    },
    FailedPollRequest: ($, { message }) => $.evolve({ busy: "", message }),
    CompletedAcquisition: ($, { id }) => {
      if ($.model.busy !== id) return $.model;
      const request = requestsOf($.queries.requests).find((item) => item.id === id);
      if (request === undefined || !terminal(request.status)) return $.model;
      if (request.status === "done") {
        return $.evolve({ busy: "", message: "Piste importée dans la bibliothèque." });
      }
      if (request.status !== "failed") return $.model;
      return $.evolve({
        busy: "",
        message: `Acquisition échec : ${request.errorCode ?? "sans code"}`,
      });
    },
    TimedOutAcquisition: ($) =>
      $.evolve({
        busy: "",
        message: "Acquisition toujours en cours, vérifie la liste des demandes.",
      }),
    FailedSearch: ($, { message }) => $.evolve({ message }),
  },
  view: (h, model) => {
    const results = AsyncResult.isSuccess(h.queries.results) ? h.queries.results.value.items : [];
    const requests = requestsOf(h.queries.requests);
    const successMessage = model.message.includes("Déjà") || model.message.includes("importée");
    return h.section(
      h.h1("Découvrir"),
      h.p
        .class("sub")
        .children(
          "Recherche distante puis acquisition ",
          h.strong("explicite"),
          ". Rien n'est téléchargé sans clic. Sans provider configuré, le serveur répond `provider_unavailable`.",
        ),
      h.form
        .class("panel", "query")
        .on("submit", () => DiscoverPageMessage.SubmittedSearch())
        .children(
          h.input
            .attr("placeholder", "Titre, artiste, album…")
            .attr("aria-label", "Recherche distante")
            .value(model.query)
            .on("input", ({ value }) => DiscoverPageMessage.UpdatedQuery({ query: value })),
          h.button.attr("type", "submit").class("btn btn-primary").children("Chercher"),
        ),
      model.message.length > 0 &&
        h.p.class(successMessage ? "muted" : "error").children(model.message),
      results.length > 0 &&
        h.div.class("panel").children(
          results.map((result) =>
            h.div.class("row").children(
              h.span
                .class("chip")
                .attr("data-kind", result.provider === "local" ? "ctx" : "gen")
                .children(result.provider),
              h.div
                .class("title")
                .children(
                  h.span(result.title),
                  h.small(`${result.artist}${result.album === null ? "" : ` — ${result.album}`}`),
                ),
              h.span.class("mono", "muted").children(secondsOf(result.durationMs)),
              h.button
                .attr("type", "button")
                .class("btn btn-primary btn-sm")
                .disabled(model.busy.length > 0)
                .on("click", DiscoverPageMessage.ClickedAcquire({ providerId: result.providerId }))
                .children(model.busy === result.providerId ? "…" : "Acquérir"),
            ),
          ),
        ),
      h.h2("Demandes récentes"),
      h.div.class("panel").children(
        (requests.length === 0 ? [] : requests).map((request) =>
          h.div
            .class("row")
            .key(request.id)
            .children(
              h.span
                .class("chip")
                .attr("data-kind", request.status === "done" ? "gen" : "ctx")
                .children(statusLabels[request.status] ?? request.status),
              h.div
                .class("title")
                .children(
                  h.span(request.title ?? request.providerId),
                  h.small(
                    `${request.artist ?? ""} · ${Math.round(request.progress * 100)}%`,
                    request.errorCode !== null && ` · ${request.errorCode}`,
                  ),
                ),
            ),
        ),
        requests.length === 0 && h.p.class("muted").children("Aucune demande."),
      ),
    );
  },
});

export const DiscoverPage = DiscoverPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      SearchDiscover.layer,
      ListAcquisitions.layer,
      AcquireTrack.layer,
      PollAcquisition.layer,
    ),
  ),
);
