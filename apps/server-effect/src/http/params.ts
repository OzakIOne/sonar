import { Effect } from "effect";
import { httpError } from "./problem.ts";

const DECIMAL_INTEGER = /^-?\d+$/u;

const decimalInteger = (raw: string): number =>
  DECIMAL_INTEGER.test(raw) ? Number(raw) : Number.NaN;

export const limitParam = (
  params: URLSearchParams,
  bounds: { readonly fallback: number; readonly max: number } = { fallback: 50, max: 200 },
) =>
  Effect.gen(function* () {
    const raw = params.get("limit");
    if (raw === null) return bounds.fallback;
    const value = decimalInteger(raw);
    if (!Number.isInteger(value) || value < 1 || value > bounds.max) {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_limit",
          detail: `limit must be an integer in 1..${bounds.max}`,
        }),
      );
    }
    return value;
  });

export const offsetParam = (params: URLSearchParams) =>
  Effect.gen(function* () {
    const raw = params.get("offset");
    if (raw === null) return 0;
    const value = decimalInteger(raw);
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

export const flagParam = (params: URLSearchParams, name: string) => {
  const raw = params.get(name);
  if (raw === null || raw === "false") return Effect.succeed(false);
  if (raw === "true") return Effect.succeed(true);
  return Effect.fail(
    httpError({ status: 422, code: "invalid_filter", detail: `${name} must be true or false` }),
  );
};

export const textParam = (params: URLSearchParams, name: string) => {
  const value = params.get(name);
  return value === null || value.trim().length === 0 ? undefined : value.trim();
};

export const integerParam = (params: URLSearchParams, name: string) =>
  Effect.gen(function* () {
    const raw = params.get(name);
    if (raw === null) return undefined;
    const value = decimalInteger(raw);
    if (!Number.isInteger(value)) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_limit", detail: `${name} must be an integer` }),
      );
    }
    return value;
  });
