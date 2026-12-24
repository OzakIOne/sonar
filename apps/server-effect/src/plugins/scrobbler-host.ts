import { Effect, Schema } from "effect";
import type {
  PluginScrobble,
  PluginScrobbler,
  PluginScrobblerConnectResult,
  PluginScrobblerContext,
  PluginScrobblerCredentials,
  PluginScrobblerField,
  PluginScrobblerManifest,
} from "./types.ts";

const CONNECT_TIMEOUT = "15 seconds";
const SUBMIT_TIMEOUT = "10 seconds";

export class ScrobblerFailed extends Schema.TaggedError<
  ScrobblerFailed,
  { readonly brand: unique symbol }
>()("ScrobblerFailed", {
  service: Schema.String,
  message: Schema.String,
}) {}

const ConnectResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("connected"),
    username: Schema.NullOr(Schema.String),
    credentials: Schema.Record(Schema.String, Schema.String),
  }),
  Schema.Struct({ status: Schema.Literal("refused") }),
]);

export interface LoadedScrobbler {
  readonly pluginId: string;
  readonly declared: PluginScrobblerManifest;
  readonly handler: PluginScrobbler;
}

export interface ScrobblerInfo {
  readonly service: string;
  readonly pluginId: string;
  readonly scrobblerId: string;
  readonly name: string;
  readonly description: string;
  readonly fields: ReadonlyArray<PluginScrobblerField>;
  readonly selfHosted: boolean;
}

export interface ScrobblerHost {
  readonly list: () => ReadonlyArray<ScrobblerInfo>;
  readonly connect: (input: {
    readonly service: string;
    readonly fields: Readonly<Partial<Record<PluginScrobblerField, string>>>;
    readonly address: string | null;
    readonly version: string;
  }) => Effect.Effect<PluginScrobblerConnectResult, ScrobblerFailed>;
  readonly submit: (input: {
    readonly service: string;
    readonly credentials: PluginScrobblerCredentials;
    readonly address: string | null;
    readonly version: string;
    readonly scrobble: PluginScrobble;
  }) => Effect.Effect<void, ScrobblerFailed>;
}

const infoOf = ({ pluginId, declared }: LoadedScrobbler): ScrobblerInfo => ({
  service: `${pluginId}/${declared.id}`,
  pluginId,
  scrobblerId: declared.id,
  name: declared.name,
  description: declared.description,
  fields: declared.fields,
  selfHosted: declared.selfHosted === true,
});

export const makeScrobblerHost = (
  scrobblers: ReadonlyArray<LoadedScrobbler>,
  logger: (message: string) => void,
): ScrobblerHost => {
  const infos = scrobblers.map(infoOf);
  const byService = new Map(scrobblers.map((entry) => [infoOf(entry).service, entry]));

  const call = <Result>(input: {
    readonly service: string;
    readonly address: string | null;
    readonly version: string;
    readonly timeout: typeof CONNECT_TIMEOUT | typeof SUBMIT_TIMEOUT;
    readonly run: (handler: PluginScrobbler, context: PluginScrobblerContext) => Promise<Result>;
  }): Effect.Effect<Result, ScrobblerFailed> => {
    const failed = (message: string) => new ScrobblerFailed({ service: input.service, message });
    const entry = byService.get(input.service);
    if (entry === undefined) return Effect.fail(failed("scrobbler is not installed"));
    return Effect.tryPromise({
      try: (signal) =>
        input.run(entry.handler, {
          address: input.address,
          version: input.version,
          signal,
          log: (message) => logger(`[plugin ${entry.pluginId}] ${message}`),
        }),
      catch: (error) => failed(error instanceof Error ? error.message : "scrobbler failed"),
    }).pipe(
      Effect.timeout(input.timeout),
      Effect.catchTag("TimeoutError", () => Effect.fail(failed("scrobbler timed out"))),
    );
  };

  return {
    list: () => infos,
    connect: (input) =>
      call({
        ...input,
        timeout: CONNECT_TIMEOUT,
        run: (handler, context) => handler.connect(input.fields, context),
      }).pipe(
        Effect.flatMap((result) =>
          Schema.decodeUnknownEffect(ConnectResult)(result).pipe(
            Effect.mapError(
              () =>
                new ScrobblerFailed({
                  service: input.service,
                  message: "invalid scrobbler answer",
                }),
            ),
          ),
        ),
      ),
    submit: (input) =>
      call({
        ...input,
        timeout: SUBMIT_TIMEOUT,
        run: (handler, context) =>
          handler.submit({ credentials: input.credentials, scrobble: input.scrobble }, context),
      }),
  };
};
