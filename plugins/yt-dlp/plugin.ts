import { Effect, Option, Schema } from "effect";
import type {
  PluginActionHandler,
  PluginContext,
  PluginJson,
  PluginModule,
} from "../../packages/contract/src/plugin.ts";
import {
  ConfigPatch,
  DEFAULT_CONFIG,
  mergeConfig,
  pythonProjectDir,
  readConfig,
  uvBinary,
  venvDir,
  writeConfig,
  type YtdlpConfig,
} from "./src/config.ts";
import { awaitJobEnd, cancelJob, clearFinishedJobs, listJobs, startJob } from "./src/jobs.ts";
import {
  ConfigInput,
  DoctorResponse,
  DownloadInput,
  InfoInput,
  InfoResponse,
  JobIdInput,
  JobRequest,
  SearchInput,
  SearchResponse,
} from "./src/protocol.ts";
import { toPluginJson } from "./src/plugin-json.ts";
import { RunnerError, runRequest } from "./src/runner.ts";

const parse = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  input: unknown,
): S["Type"] | null => Option.getOrNull(Schema.decodeUnknownOption(schema)(input));

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const protocolFailure = (): RunnerError =>
  new RunnerError({
    code: "protocol",
    message: "The yt-dlp worker answered an unexpected shape",
  });

const decodeOrFail = <S extends Schema.Decoder<unknown, never>>(
  schema: S,
  raw: unknown,
): Effect.Effect<S["Type"], RunnerError> => {
  const decoded = parse(schema, raw);
  return decoded === null ? Effect.fail(protocolFailure()) : Effect.succeed(decoded);
};

const CodedError = Schema.Struct({ code: Schema.String });

const codeOf = (error: unknown): string => {
  const decoded = parse(CodedError, error);
  return decoded === null ? "action_failed" : decoded.code;
};

const runAction = <Value, Failure>(program: Effect.Effect<Value, Failure>): Promise<PluginJson> =>
  Effect.runPromise(
    program.pipe(
      Effect.flatMap(toPluginJson),
      Effect.catch((error) => Effect.succeed({ error: messageOf(error), code: codeOf(error) })),
    ),
  );

const doctorAction: PluginActionHandler = (_input, context) =>
  runAction(
    Effect.gen(function* () {
      const raw = yield* runRequest({ command: "doctor", input: {}, timeoutMs: 300_000 });
      const report = yield* decodeOrFail(DoctorResponse, raw);
      return {
        ...report,
        uv: uvBinary(),
        venvDir: venvDir(),
        pythonDir: pythonProjectDir(),
        inboxDir: context.inboxDir,
      };
    }),
  );

const infoAction: PluginActionHandler = (input) => {
  const parsed = parse(InfoInput, input);
  if (parsed === null) return { error: "Invalid input: { url, playlist? }" };
  return runAction(
    Effect.gen(function* () {
      const raw = yield* runRequest({ command: "info", input: parsed, timeoutMs: 180_000 });
      return yield* decodeOrFail(InfoResponse, raw);
    }),
  );
};

const searchAction: PluginActionHandler = (input) => {
  const parsed = parse(SearchInput, input);
  if (parsed === null) return { error: "Invalid input: { query, limit? }" };
  return runAction(
    Effect.gen(function* () {
      const raw = yield* runRequest({ command: "search", input: parsed, timeoutMs: 180_000 });
      return yield* decodeOrFail(SearchResponse, raw);
    }),
  );
};

const jobRequest = (
  config: YtdlpConfig,
  input: typeof DownloadInput.Type,
): Record<string, unknown> => ({
  url: input.url,
  audioFormat: input.audioFormat ?? config.audioFormat,
  mediaMode: input.mediaMode ?? config.mediaMode,
  videoFormat: input.videoFormat ?? config.videoFormat,
  playlist: input.playlist ?? config.playlist,
  embedMetadata: input.embedMetadata ?? config.embedMetadata,
  embedThumbnail: input.embedThumbnail ?? config.embedThumbnail,
  cookieFile: config.cookieFile,
  proxy: config.proxy,
  retries: config.retries,
});

const scanWhenJobDone = (input: { readonly context: PluginContext; readonly jobId: string }) =>
  Effect.gen(function* () {
    const state = yield* awaitJobEnd({ jobId: input.jobId });
    if (state !== "done") return;
    yield* Effect.tryPromise({
      try: () => input.context.requestLibraryScan(),
      catch: (error) => new RunnerError({ code: "scan_request", message: messageOf(error) }),
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        input.context.log("yt-dlp could not request a library scan: " + messageOf(error)),
      ),
    ),
  );

const downloadAction: PluginActionHandler = (input, context) => {
  const parsed = parse(DownloadInput, input);
  if (parsed === null) {
    return {
      error:
        "Invalid input: { url, mediaMode?, audioFormat?, videoFormat?, playlist?, embedMetadata?, embedThumbnail? }",
    };
  }
  return runAction(
    Effect.gen(function* () {
      const config = yield* readConfig(context);
      const request = jobRequest(config, parsed);
      const decoded = parse(JobRequest, request);
      if (decoded === null) return yield* Effect.fail(protocolFailure());
      const started = yield* startJob({
        request: decoded,
        concurrency: config.concurrency,
        inboxDir: context.inboxDir,
      });
      context.log("yt-dlp download " + started.jobId + " started for " + parsed.url);
      yield* Effect.forkDetach(scanWhenJobDone({ context, jobId: started.jobId }));
      return started;
    }),
  );
};

const jobsAction: PluginActionHandler = () =>
  runAction(
    Effect.gen(function* () {
      const jobs = yield* listJobs();
      return {
        jobs,
        running: jobs.filter((job) => job.state === "running").length,
      };
    }),
  );

const cancelAction: PluginActionHandler = (input) => {
  const parsed = parse(JobIdInput, input);
  if (parsed === null) return { error: "Invalid input: { jobId }" };
  return runAction(cancelJob(parsed.jobId));
};

const clearAction: PluginActionHandler = () => runAction(clearFinishedJobs());

const readOnlyConfig = (context: PluginContext): Promise<PluginJson> =>
  runAction(
    Effect.gen(function* () {
      const config = yield* readConfig(context);
      return { config, defaults: DEFAULT_CONFIG };
    }),
  );

const configAction: PluginActionHandler = (input, context) => {
  if (input === null || input === undefined) return readOnlyConfig(context);
  const parsed = parse(ConfigInput, input);
  if (parsed === null) return { error: "Invalid input: { patch? }" };
  if (parsed.patch === undefined) return readOnlyConfig(context);
  const patch = parse(ConfigPatch, parsed.patch);
  if (patch === null) {
    return {
      error:
        "Invalid config patch: mediaMode, audioFormat, videoFormat, playlist, embedMetadata, embedThumbnail, concurrency (1 to 8), cookieFile, proxy, retries (0 to 10)",
    };
  }
  return runAction(
    Effect.gen(function* () {
      const current = yield* readConfig(context);
      const next = yield* Effect.try({
        try: () => mergeConfig(current, patch),
        catch: (error) => new RunnerError({ code: "invalid_input", message: messageOf(error) }),
      });
      const saved = yield* writeConfig(context, next);
      context.log("yt-dlp config updated");
      return { config: saved };
    }),
  );
};

const plugin = {
  actions: {
    doctor: doctorAction,
    info: infoAction,
    search: searchAction,
    download: downloadAction,
    jobs: jobsAction,
    cancel: cancelAction,
    clear: clearAction,
    config: configAction,
  },
} satisfies PluginModule;

export default plugin;
