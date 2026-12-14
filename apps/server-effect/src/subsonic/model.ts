import { Effect, Option, Schema } from "effect";

export type SubsonicScalar = string | number | boolean;

export interface SubsonicObject {
  readonly [key: string]: SubsonicValue | undefined;
}

export type SubsonicValue =
  | SubsonicScalar
  | SubsonicObject
  | ReadonlyArray<SubsonicObject>
  | ReadonlyArray<SubsonicScalar>;

const SubsonicErrorCodeSchema = Schema.Literals([0, 10, 40, 43, 44, 50, 70]);

export const SubsonicErrorCode = {
  generic: 0,
  missingParameter: 10,
  wrongCredentials: 40,
  conflictingAuthentication: 43,
  invalidApiKey: 44,
  notAuthorized: 50,
  notFound: 70,
} satisfies Record<string, typeof SubsonicErrorCodeSchema.Type>;

export class SubsonicError extends Schema.TaggedError<
  SubsonicError,
  { readonly brand: unique symbol }
>()("SubsonicError", {
  code: SubsonicErrorCodeSchema,
  message: Schema.String,
}) {}

export const subsonicError = (
  code: SubsonicError["code"],
  message: string,
): Effect.Effect<never, SubsonicError> => Effect.fail(new SubsonicError({ code, message }));

export const notFound = (what: string) =>
  subsonicError(SubsonicErrorCode.notFound, `${what} not found`);

export const notAuthorized = (message: string) =>
  subsonicError(SubsonicErrorCode.notAuthorized, message);

export interface SubsonicParams {
  readonly first: (name: string) => string | undefined;
  readonly all: (name: string) => ReadonlyArray<string>;
}

export const makeSubsonicParams = (params: URLSearchParams): SubsonicParams => ({
  first: (name) => {
    const value = params.get(name);
    return value === null ? undefined : value;
  },
  all: (name) => params.getAll(name),
});

export const requiredParam = (params: SubsonicParams, name: string) =>
  Effect.gen(function* () {
    const value = params.first(name);
    if (value === undefined || value.length === 0) {
      return yield* subsonicError(
        SubsonicErrorCode.missingParameter,
        `Required parameter is missing: ${name}`,
      );
    }
    return value;
  });

const decodeInteger = Schema.decodeUnknownOption(Schema.FiniteFromString.check(Schema.isInt()));

export const integerParam = (
  params: SubsonicParams,
  input: { readonly name: string; readonly min: number; readonly max: number },
) =>
  Effect.gen(function* () {
    const raw = params.first(input.name);
    if (raw === undefined || raw.length === 0) return Option.none<number>();
    const decoded = decodeInteger(raw);
    if (Option.isNone(decoded) || decoded.value < input.min) {
      return yield* subsonicError(
        SubsonicErrorCode.generic,
        `Parameter ${input.name} must be an integer >= ${input.min}`,
      );
    }
    return Option.some(Math.min(decoded.value, input.max));
  });

export const countParam = (
  params: SubsonicParams,
  input: { readonly name: string; readonly fallback: number },
) =>
  integerParam(params, { name: input.name, min: 0, max: 500 }).pipe(
    Effect.map(Option.getOrElse(() => input.fallback)),
  );

export const offsetParam = (params: SubsonicParams, name: string) =>
  integerParam(params, { name, min: 0, max: Number.MAX_SAFE_INTEGER }).pipe(
    Effect.map(Option.getOrElse(() => 0)),
  );
