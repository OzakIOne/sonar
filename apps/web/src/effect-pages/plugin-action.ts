import { Effect, Option, Schema } from "effect";
import { api } from "../lib/client.ts";
import { ApiFailure, decodeInto, fetchFailure } from "./queries.ts";

const PluginFailure = Schema.Struct({
  error: Schema.String,
  code: Schema.optionalKey(Schema.String),
});

const decodePluginFailure = Schema.decodeUnknownOption(PluginFailure);

export const decodePluginResult =
  <Decoded extends Schema.Top>(schema: Decoded) =>
  <Input>(result: Input) =>
    decodeInto(schema)(result).pipe(
      Effect.catch((decodeError) =>
        Option.match(decodePluginFailure(result), {
          onNone: () => Effect.fail(decodeError),
          onSome: (failure) =>
            Effect.fail(
              new ApiFailure({
                code: failure.code ?? "plugin_error",
                detail: failure.error,
                status: 200,
              }),
            ),
        }),
      ),
    );

export const runPluginAction = (options: {
  readonly pluginId: string;
  readonly action: string;
  readonly input?: Schema.JsonObject | undefined;
}) =>
  fetchFailure(() =>
    api.plugins.action({
      pluginId: options.pluginId,
      action: options.action,
      input: options.input,
    }),
  );

export const pluginActionClient =
  (pluginId: string) =>
  <Decoded extends Schema.Top>(options: {
    readonly schema: Decoded;
    readonly action: string;
    readonly input?: Schema.JsonObject;
  }) =>
    runPluginAction({ pluginId, action: options.action, input: options.input ?? {} }).pipe(
      Effect.flatMap((response) => decodePluginResult(options.schema)(response.result)),
    );

export const failureDetail = (error: ApiFailure): string =>
  error.detail.length > 0 ? error.detail : error.code;

export const clampInteger = (options: {
  readonly raw: string;
  readonly fallback: number;
  readonly minimum: number;
  readonly maximum: number;
}): number => {
  const value = Number.parseInt(options.raw, 10);
  if (!Number.isFinite(value)) return options.fallback;
  return Math.max(options.minimum, Math.min(options.maximum, value));
};
