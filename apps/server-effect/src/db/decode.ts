import { Effect, Option, Schema } from "effect";

export class RowDecodeError extends Schema.TaggedError<
  RowDecodeError,
  { readonly brand: unique symbol }
>()("RowDecodeError", {
  message: Schema.String,
}) {}

export const decodeRows = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  rows: ReadonlyArray<unknown>,
): Effect.Effect<ReadonlyArray<S["Type"]>, RowDecodeError> =>
  Schema.decodeUnknownEffect(Schema.Array(schema))(rows).pipe(
    Effect.mapError((issue) => new RowDecodeError({ message: issue.message })),
  );

export const decodeRowOption = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  row: unknown,
): Effect.Effect<Option.Option<S["Type"]>, RowDecodeError> => {
  if (row === undefined) return Effect.succeed(Option.none());
  return Schema.decodeUnknownEffect(schema)(row).pipe(
    Effect.map(Option.some),
    Effect.mapError((issue) => new RowDecodeError({ message: issue.message })),
  );
};
