import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { h } from "sigil/dom";
import { Query } from "sigil/query";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { SonarApiErrorInstance } from "./queries.ts";
import { QueryResult } from "./schemas.ts";

const t = createTranslator("fr");

const styles = {
  box: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    padding: "3",
    borderRadius: "sm",
    backgroundColor: "dangerSoft",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "danger",
  }),
  errorText: css.class({
    margin: "0",
    fontSize: "sm",
    color: "danger",
  }),
  source: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    color: "fg",
    backgroundColor: "surface1",
    padding: "2",
    borderRadius: "xs",
    overflowX: "auto",
  }),
  mark: css.class({
    backgroundColor: "danger",
    color: "accentFg",
    borderRadius: "xs",
    paddingInline: "0.5",
  }),
};

export class QueryFailure extends Schema.TaggedError<
  QueryFailure,
  { readonly brand: unique symbol }
>()("sonar/web/QueryFailure", {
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
    : Schema.is(SonarApiErrorInstance)(error)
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

export const RunQuery = Query.make({
  name: "query/RunQuery",
  arg: Schema.Struct({ query: Schema.String, limit: Schema.Number }),
  lookup: ({ query, limit }) =>
    Effect.tryPromise({
      try: () => api.views.run({ query, limit }),
      catch: queryFailure,
    }).pipe(Effect.flatMap(decodeResult)),
  staleTime: 10_000,
});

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

export const QueryError = (options: {
  readonly failure: QueryFailure;
  readonly text: string;
  readonly id?: string;
}) => {
  const marked =
    options.failure.code === "invalid_query" && options.failure.position !== null
      ? sliceAt(options.text, options.failure.position)
      : null;
  return h.div(
    { class: `query-error ${styles.box}`, role: "alert", id: options.id },
    h.p({ class: `field-error ${styles.errorText}` }, queryErrorText(options.failure)),
    marked === null
      ? null
      : h.code(
          { class: `query-error-source ${styles.source}`, "aria-hidden": "true" },
          marked.before,
          h.mark({ class: styles.mark }, marked.token),
          marked.after,
        ),
  );
};
