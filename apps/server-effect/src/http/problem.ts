import { HttpServerResponse } from "effect/http";
import { Schema } from "effect";

export class HttpError extends Schema.TaggedError<HttpError>()("HttpError", {
  status: Schema.Number,
  code: Schema.String,
  detail: Schema.String,
}) {}

export const httpError = (status: number, code: string, detail: string): HttpError =>
  new HttpError({ status, code, detail });

export const problemResponse = (error: HttpError): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(
    {
      type: `https://sonar.local/problems/${error.code}`,
      title: error.code,
      status: error.status,
      detail: error.detail,
      instance: "",
      code: error.code,
    },
    { status: error.status, contentType: "application/problem+json" },
  );
