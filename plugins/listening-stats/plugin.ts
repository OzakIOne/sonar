import type {
  PluginContext,
  PluginHookHandler,
  PluginJson,
  PluginModule,
  PluginStorage,
} from "../../packages/contract/src/plugin.ts";

type State = {
  readonly plays: number;
  readonly lastTitle: string | null;
  readonly updatedAt: string | null;
};

const EMPTY: State = { plays: 0, lastTitle: null, updatedAt: null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readState = async (storage: PluginStorage): Promise<State> => {
  const value = await storage.read();
  if (!isRecord(value)) return EMPTY;
  return {
    plays: typeof value["plays"] === "number" ? value["plays"] : 0,
    lastTitle: typeof value["lastTitle"] === "string" ? value["lastTitle"] : null,
    updatedAt: typeof value["updatedAt"] === "string" ? value["updatedAt"] : null,
  };
};

const onPlay: PluginHookHandler = async (payload, context) => {
  const state = await readState(context.storage);
  const title =
    isRecord(payload) && typeof payload["trackId"] === "string" ? payload["trackId"] : null;
  const next: State = {
    plays: state.plays + 1,
    lastTitle: title,
    updatedAt: new Date().toISOString(),
  };
  await context.storage.write(next);
  context.log(`play #${next.plays} recorded`);
};

const plugin = {
  hooks: {
    "play.recorded": onPlay,
  },
  actions: {
    summary: async (_input: PluginJson, context: PluginContext) => readState(context.storage),
    reset: async (_input: PluginJson, context: PluginContext) => {
      await context.storage.write(EMPTY);
      return { reset: true };
    },
  },
} satisfies PluginModule;

export default plugin;
