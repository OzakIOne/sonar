import { Context, Effect, Schema } from "effect";
import { httpError, type HttpError } from "../http/problem.ts";
import type {
  PluginActionHandler,
  PluginActionInfo,
  PluginContext,
  PluginEventName,
  PluginHookHandler,
  PluginInfoDto,
  PluginJson,
  PluginManifest,
  PluginStorage,
  PluginThemeDto,
  PluginUiDto,
} from "./types.ts";

class PluginHookFailed extends Schema.TaggedError<
  PluginHookFailed,
  { readonly brand: unique symbol }
>()("PluginHookFailed", {
  pluginId: Schema.String,
  event: Schema.String,
  cause: Schema.Defect(),
}) {}

export interface LoadedPlugin {
  readonly manifest: PluginManifest;
  readonly actions: Readonly<
    Record<string, { readonly description: string; readonly handler: PluginActionHandler }>
  >;
  readonly hooks: Readonly<Partial<Record<PluginEventName, PluginHookHandler>>>;
  readonly storage: PluginStorage;
  readonly themes?: ReadonlyArray<PluginThemeDto>;
  readonly ui?: PluginUiDto;
}

export interface PluginHostShape {
  readonly list: () => ReadonlyArray<PluginInfoDto>;
  readonly run: (input: {
    readonly pluginId: string;
    readonly action: string;
    readonly user: {
      readonly id: string;
      readonly username: string;
      readonly role: "owner" | "member";
    };
    readonly input: PluginJson;
    readonly requestLibraryScan: () => Promise<void>;
    readonly inboxDir: string;
  }) => Effect.Effect<PluginJson, HttpError>;
  readonly emit: (event: PluginEventName, payload: PluginJson) => Effect.Effect<void>;
}

export class PluginHost extends Context.Service<PluginHost, PluginHostShape>()(
  "sonar/PluginHost",
) {}

const actionInfos = (actions: LoadedPlugin["actions"]): ReadonlyArray<PluginActionInfo> =>
  Object.entries(actions).map(([name, action]) => ({ name, description: action.description }));

export const makePluginHost = (
  plugins: ReadonlyArray<LoadedPlugin>,
  logger: (message: string) => void = (message) => process.stderr.write(`${message}\n`),
): PluginHostShape => {
  const byId = new Map(plugins.map((plugin) => [plugin.manifest.id, plugin]));
  const queues = new Map<string, Promise<void>>();

  const serialized = <T>(pluginId: string, task: () => Promise<T>): Promise<T> => {
    const previous = queues.get(pluginId) ?? Promise.resolve();
    const current = previous.then(task, task);
    queues.set(
      pluginId,
      current.then(
        () => undefined,
        () => undefined,
      ),
    );
    return current;
  };

  return {
    list: () =>
      plugins.map((plugin) => ({
        id: plugin.manifest.id,
        name: plugin.manifest.name,
        version: plugin.manifest.version,
        description: plugin.manifest.description,
        enabled: true,
        actions: actionInfos(plugin.actions),
        ...(plugin.themes !== undefined && plugin.themes.length > 0
          ? { themes: plugin.themes }
          : {}),
        ...(plugin.ui !== undefined ? { ui: plugin.ui } : {}),
      })),
    run: ({ pluginId, action, user, input, requestLibraryScan, inboxDir }) =>
      Effect.gen(function* () {
        if (user.role !== "owner") {
          return yield* Effect.fail(
            httpError({ status: 403, code: "forbidden", detail: "Owner only" }),
          );
        }
        const plugin = byId.get(pluginId);
        if (plugin === undefined) {
          return yield* Effect.fail(
            httpError({ status: 404, code: "plugin_not_found", detail: "Unknown plugin" }),
          );
        }
        const handler = plugin.actions[action]?.handler;
        if (handler === undefined) {
          return yield* Effect.fail(
            httpError({ status: 404, code: "action_not_found", detail: "Unknown plugin action" }),
          );
        }
        const context: PluginContext = {
          userId: user.id,
          username: user.username,
          role: user.role,
          requestLibraryScan,
          inboxDir,
          storage: plugin.storage,
          log: (message) => logger(`[plugin ${pluginId}] ${message}`),
        };
        const result = yield* Effect.tryPromise({
          try: () => serialized(pluginId, async () => handler(input, context)),
          catch: (error) =>
            httpError({
              status: 500,
              code: "plugin_error",
              detail: `Plugin ${pluginId} failed: ${error instanceof Error ? error.message : "unknown error"}`,
            }),
        });
        return result;
      }),
    emit: (event, payload) =>
      Effect.gen(function* () {
        for (const plugin of plugins) {
          const hook = plugin.hooks[event];
          if (hook === undefined) continue;
          yield* Effect.result(
            Effect.tryPromise({
              try: () =>
                serialized(plugin.manifest.id, async () =>
                  hook(payload, {
                    storage: plugin.storage,
                    log: (message) => logger(`[plugin ${plugin.manifest.id}] ${message}`),
                  }),
                ),
              catch: (error) => {
                logger(
                  `[plugin ${plugin.manifest.id}] hook ${event} failed: ${error instanceof Error ? error.message : "unknown error"}`,
                );
                return new PluginHookFailed({ pluginId: plugin.manifest.id, event, cause: error });
              },
            }),
          );
        }
      }),
  };
};

export const emptyPluginHost = (): PluginHostShape => makePluginHost([], () => undefined);
