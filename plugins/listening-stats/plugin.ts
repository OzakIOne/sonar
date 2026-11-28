import type {
  PluginContext,
  PluginHookHandler,
} from "../../apps/server-effect/src/plugins/types.ts";

interface State {
  readonly plays: number;
  readonly lastTitle: string | null;
  readonly updatedAt: string | null;
}

const EMPTY: State = { plays: 0, lastTitle: null, updatedAt: null };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readState = async (context: PluginContext): Promise<State> => {
  const value = await context.storage.read();
  if (!isRecord(value)) return EMPTY;
  return {
    plays: typeof value["plays"] === "number" ? value["plays"] : 0,
    lastTitle: typeof value["lastTitle"] === "string" ? value["lastTitle"] : null,
    updatedAt: typeof value["updatedAt"] === "string" ? value["updatedAt"] : null,
  };
};

const onPlay: PluginHookHandler = async (payload, context) => {
  const state = await readState({
    ...context,
    userId: "system",
    username: "system",
    role: "owner",
  });
  const title =
    isRecord(payload) && typeof payload["trackId"] === "string" ? payload["trackId"] : null;
  await context.storage.write({
    plays: state.plays + 1,
    lastTitle: title,
    updatedAt: new Date().toISOString(),
  } satisfies State);
  context.log(`play #${state.plays + 1} recorded`);
};

export default {
  hooks: {
    "play.recorded": onPlay,
  },
  actions: {
    summary: async (_input: unknown, context: PluginContext) => readState(context),
    reset: async (_input: unknown, context: PluginContext) => {
      await context.storage.write(EMPTY);
      return { reset: true };
    },
  },
};
