import { Effect, Schema } from "effect";
import type { PluginJson } from "../../../packages/contract/src/plugin.ts";

export class PluginJsonError extends Schema.TaggedError<
  PluginJsonError,
  { readonly brand: unique symbol }
>()("PluginJsonError", {
  message: Schema.String,
}) {}

const decodeJsonText = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));

export const toPluginJson = <A>(value: A): Effect.Effect<PluginJson, PluginJsonError> =>
  Effect.try({
    try: () => JSON.stringify(value),
    catch: (error) =>
      new PluginJsonError({ message: error instanceof Error ? error.message : String(error) }),
  }).pipe(
    Effect.flatMap(decodeJsonText),
    Effect.mapError((error) =>
      error instanceof PluginJsonError ? error : new PluginJsonError({ message: error.message }),
    ),
  );

const decodeJsonTextSync = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

export const pluginJsonOf = <A>(value: A): PluginJson => decodeJsonTextSync(JSON.stringify(value));
