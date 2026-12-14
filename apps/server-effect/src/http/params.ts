import { Effect } from "effect";
import { httpError } from "./problem.ts";

export const limitParam = (params: URLSearchParams) =>
  Effect.gen(function* () {
    const raw = params.get("limit");
    if (raw === null) return 50;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 200) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_limit",
          detail: "limit must be an integer in 1..200",
        }),
      );
    }
    return value;
  });

export const offsetParam = (params: URLSearchParams) =>
  Effect.gen(function* () {
    const raw = params.get("offset");
    if (raw === null) return 0;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 0) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_limit",
          detail: "offset must be a non-negative integer",
        }),
      );
    }
    return value;
  });

export const textParam = (params: URLSearchParams, name: string) => {
  const value = params.get(name);
  return value === null || value.trim().length === 0 ? undefined : value.trim();
};

export const integerParam = (params: URLSearchParams, name: string) =>
  Effect.gen(function* () {
    const raw = params.get(name);
    if (raw === null) return undefined;
    const value = Number(raw);
    if (!Number.isInteger(value)) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_limit", detail: `${name} must be an integer` }),
      );
    }
    return value;
  });
