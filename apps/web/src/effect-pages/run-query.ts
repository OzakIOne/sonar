import { Query } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { api } from "../lib/client.ts";
import { Track } from "./schemas.ts";

const t = createTranslator("fr");

export class QueryFailure extends Schema.TaggedError<QueryFailure>()("sonar/web/QueryFailure", {
  code: Schema.String,
  detail: Schema.String,
  status: Schema.Number,
  position: Schema.NullOr(Schema.Number),
}) {}

const Problem = Schema.Struct({ position: Schema.optionalKey(Schema.Number) });

const detailPositionPattern = /\(position\s+(\d+)\)/i;

const positionOf = (problem: unknown, detail: string): number | null => {
  const fromProblem = Option.match(Schema.decodeUnknownOption(Problem)(problem), {
    onNone: () => null,
    onSome: (decoded) => decoded.position ?? null,
  });
  if (fromProblem !== null) return fromProblem;
  const matched = detailPositionPattern.exec(detail);
  if (matched === null) return null;
  const parsed = Number.parseInt(matched[1] ?? "", 10);
  return Number.isNaN(parsed) ? null : parsed;
};

export const queryFailure = (error: unknown): QueryFailure =>
  error instanceof QueryFailure
    ? error
    : error instanceof SonarApiError
      ? new QueryFailure({
          code: error.code,
          detail: error.detail,
          status: error.status,
          position: positionOf(error.problem, error.detail),
        })
      : new QueryFailure({
          code: "unexpected",
          detail: error instanceof Error ? error.message : "unexpected",
          status: 0,
          position: null,
        });

const QueryResult = Schema.Struct({
  query: Schema.String,
  sort: Schema.String,
  items: Schema.Array(Track),
  total: Schema.Number,
  limit: Schema.Number,
  offset: Schema.Number,
  special: Schema.optional(Schema.Array(Schema.String)),
});

const decodeResult = (value: unknown) =>
  Schema.decodeUnknownEffect(QueryResult)(value).pipe(
    Effect.mapError(
      (issue) =>
        new QueryFailure({
          code: "invalid_response",
          detail: issue.message,
          status: 0,
          position: null,
        }),
    ),
  );

export class RunQuery extends Query.Service<RunQuery>()("query/RunQuery", {
  args: { query: Schema.String, limit: Schema.Number },
  success: QueryResult,
  error: QueryFailure,
  staleTime: "10 seconds",
}) {
  static readonly layer = this.toLayer(({ query, limit }) =>
    Effect.tryPromise({
      try: () => api.views.run({ query, limit }),
      catch: queryFailure,
    }).pipe(Effect.flatMap(decodeResult)),
  );
}

export const queryErrorText = (failure: QueryFailure): string => {
  if (failure.code !== "invalid_query") return t("rules.error.generic");
  return failure.position === null
    ? t("rules.error.invalidNoPosition")
    : t("rules.error.invalid", { position: failure.position + 1 });
};

const sliceAt = (text: string, position: number) => {
  const characters = Array.from(text);
  const at = Math.min(Math.max(position, 0), characters.length);
  return {
    before: characters.slice(0, at).join(""),
    token: characters[at] ?? " ",
    after: characters.slice(at + 1).join(""),
  };
};

export const QueryError = <Msg>(
  h: Html.H<Msg>,
  options: { readonly failure: QueryFailure; readonly text: string; readonly id?: string },
) => {
  const marked =
    options.failure.code === "invalid_query" && options.failure.position !== null
      ? sliceAt(options.text, options.failure.position)
      : null;
  return h.div
    .class("query-error")
    .attrs({ role: "alert", id: options.id })
    .children(
      h.p.class("field-error").children(queryErrorText(options.failure)),
      marked !== null &&
        h.code
          .class("query-error-source")
          .attr("aria-hidden", "true")
          .children(marked.before, h.mark(marked.token), marked.after),
    );
};
