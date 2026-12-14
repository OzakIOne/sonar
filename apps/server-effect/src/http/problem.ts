import { HttpServerResponse } from "effect/http";
import { Schema } from "effect";

export class HttpError extends Schema.TaggedError<HttpError, { readonly brand: unique symbol }>()(
  "HttpError",
  {
    status: Schema.Number,
    code: Schema.String,
    detail: Schema.String,
    position: Schema.optionalKey(Schema.Number),
    retryAfterSeconds: Schema.optionalKey(Schema.Number),
  },
) {}

export const httpError = (input: {
  readonly status: number;
  readonly code: string;
  readonly detail: string;
}): HttpError => new HttpError({ status: input.status, code: input.code, detail: input.detail });

export const rateLimited = (input: {
  readonly detail: string;
  readonly retryAfterSeconds: number;
}) =>
  new HttpError({
    status: 429,
    code: "rate_limited",
    detail: input.detail,
    retryAfterSeconds: input.retryAfterSeconds,
  });

export const invalidQueryAt = (input: { readonly message: string; readonly position: number }) =>
  new HttpError({
    status: 422,
    code: "invalid_query",
    detail: `${input.message} (position ${input.position})`,
    position: input.position,
  });

export const problemResponse = (error: HttpError): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(
    {
      type: `https://sonar.local/problems/${error.code}`,
      title: error.code,
      status: error.status,
      detail: error.detail,
      instance: "",
      code: error.code,
      ...(error.position === undefined ? {} : { position: error.position }),
    },
    {
      status: error.status,
      contentType: "application/problem+json",
      ...(error.retryAfterSeconds === undefined
        ? {}
        : { headers: { "retry-after": String(error.retryAfterSeconds) } }),
    },
  );
