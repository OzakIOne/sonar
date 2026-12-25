// @vitest-environment happy-dom
import { Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { PluginDetailPage } from "./plugin-detail.ts";
import { ToastRegion } from "./toast-region.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const ytDlpPlugin = {
  id: "yt-dlp",
  name: "yt-dlp",
  version: "1.0.0",
  description: "Télécharge l'audio d'une URL.",
  enabled: true,
  actions: [
    { name: "doctor", description: "Vérifie l'installation." },
    { name: "info", description: "Résout une URL." },
    { name: "search", description: "Cherche des candidats." },
    { name: "download", description: "Lance un téléchargement." },
    { name: "jobs", description: "Liste les téléchargements." },
    { name: "cancel", description: "Annule une tâche." },
    { name: "clear", description: "Efface l'historique terminé." },
    { name: "config", description: "Lit ou modifie les réglages." },
  ],
};

const ConfigValueSchema = Schema.Struct({
  audioFormat: Schema.String,
  mediaMode: Schema.String,
  videoFormat: Schema.String,
  playlist: Schema.Boolean,
  embedMetadata: Schema.Boolean,
  embedThumbnail: Schema.Boolean,
  concurrency: Schema.Number,
  cookieFile: Schema.NullOr(Schema.String),
  proxy: Schema.NullOr(Schema.String),
  retries: Schema.Number,
});

type ConfigValue = typeof ConfigValueSchema.Type;

const ConfigPatchSchema = Schema.Struct({
  audioFormat: Schema.optionalKey(Schema.String),
  mediaMode: Schema.optionalKey(Schema.String),
  videoFormat: Schema.optionalKey(Schema.String),
  playlist: Schema.optionalKey(Schema.Boolean),
  embedMetadata: Schema.optionalKey(Schema.Boolean),
  embedThumbnail: Schema.optionalKey(Schema.Boolean),
  concurrency: Schema.optionalKey(Schema.Number),
  cookieFile: Schema.optionalKey(Schema.NullOr(Schema.String)),
  proxy: Schema.optionalKey(Schema.NullOr(Schema.String)),
  retries: Schema.optionalKey(Schema.Number),
});

const ConfigInputSchema = Schema.Struct({ patch: ConfigPatchSchema });

const baseConfig: ConfigValue = {
  audioFormat: "opus",
  mediaMode: "audio",
  videoFormat: "mp4",
  playlist: true,
  embedMetadata: false,
  embedThumbnail: true,
  concurrency: 2,
  cookieFile: "/data/cookies.txt",
  proxy: null,
  retries: 5,
};

const baseDoctor = {
  python: "3.12.7",
  ytDlp: "2026.12.16",
  ffmpegPath: "/usr/local/bin/ffmpeg",
  ready: true,
};

const runningJob = {
  id: "job-1",
  url: "https://example.org/watch?v=abc",
  state: "running" as const,
  startedAt: "2026-12-16T10:00:00Z",
  stalled: true,
  progress: {
    status: "downloading",
    downloadedBytes: 50,
    totalBytes: 200,
    speed: null,
    etaSeconds: null,
    filename: null,
    message: null,
    updatedAt: "2026-12-16T10:00:01Z",
  },
  files: [],
  error: null,
};

const mockPluginList = () =>
  vi.spyOn(api.plugins, "list").mockResolvedValue({
    items: [ytDlpPlugin],
    total: 1,
    limit: 20,
    offset: 0,
  });

interface YtDlpOverrides {
  readonly config?: () => unknown;
  readonly jobs?: () => unknown;
  readonly download?: (input: unknown) => unknown;
  readonly cancel?: (input: unknown) => unknown;
  readonly clear?: () => unknown;
  readonly doctor?: () => unknown;
}

const mockYtDlp = (overrides: YtDlpOverrides = {}) => {
  let currentConfig: ConfigValue = baseConfig;
  const actionSpy = vi.spyOn(api.plugins, "action").mockImplementation(async (request) => {
    if (request.pluginId !== "yt-dlp") return { ok: true, result: {} };
    switch (request.action) {
      case "config": {
        if (overrides.config !== undefined) {
          return { ok: true, result: overrides.config() };
        }
        const parsed = Option.getOrUndefined(
          Schema.decodeUnknownOption(ConfigInputSchema)(request.input),
        );
        if (parsed !== undefined) {
          const patch = parsed.patch;
          currentConfig = {
            audioFormat: patch.audioFormat ?? currentConfig.audioFormat,
            mediaMode: patch.mediaMode ?? currentConfig.mediaMode,
            videoFormat: patch.videoFormat ?? currentConfig.videoFormat,
            playlist: patch.playlist ?? currentConfig.playlist,
            embedMetadata: patch.embedMetadata ?? currentConfig.embedMetadata,
            embedThumbnail: patch.embedThumbnail ?? currentConfig.embedThumbnail,
            concurrency: patch.concurrency ?? currentConfig.concurrency,
            cookieFile:
              patch.cookieFile === undefined ? currentConfig.cookieFile : patch.cookieFile,
            proxy: patch.proxy === undefined ? currentConfig.proxy : patch.proxy,
            retries: patch.retries ?? currentConfig.retries,
          };
          return { ok: true, result: { config: currentConfig } };
        }
        return { ok: true, result: { config: currentConfig, defaults: baseConfig } };
      }
      case "jobs":
        return {
          ok: true,
          result: overrides.jobs === undefined ? { jobs: [], running: 0 } : overrides.jobs(),
        };
      case "download":
        return {
          ok: true,
          result:
            overrides.download === undefined
              ? { jobId: "job-1" }
              : overrides.download(request.input),
        };
      case "cancel":
        return {
          ok: true,
          result:
            overrides.cancel === undefined ? { cancelled: true } : overrides.cancel(request.input),
        };
      case "clear":
        return {
          ok: true,
          result: overrides.clear === undefined ? { cleared: 0 } : overrides.clear(),
        };
      case "doctor":
        return {
          ok: true,
          result: overrides.doctor === undefined ? baseDoctor : overrides.doctor(),
        };
      default:
        return { ok: true, result: {} };
    }
  });
  return { actionSpy };
};

const renderPage = () => h.div(PluginDetailPage({ pluginId: "yt-dlp" }), ToastRegion());

test("yt-dlp plugin UI exposes options, saves defaults and starts a download", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { actionSpy } = mockYtDlp();
        mockPluginList();

        const scene = yield* Scene.make(renderPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Télécharger audio ou clip")).toBeVisible;
        yield* scene.expect(role("button", { name: "Télécharger" })).toBeDisabled;
        yield* scene.expect(label("Format audio")).toHaveValue("opus");
        yield* scene.expect(label("Contenu par défaut")).toHaveValue("audio");
        yield* scene.expect(label("Format audio par défaut")).toHaveValue("opus");
        yield* scene.expect(label("Format vidéo par défaut")).toHaveValue("mp4");
        yield* scene.expect(label("Téléchargements simultanés (1 à 8)")).toHaveValue("2");
        yield* scene.expect(label("Tentatives réseau (0 à 10)")).toHaveValue("5");
        yield* scene.expect(label("Proxy (optionnel)")).toHaveValue("");
        yield* scene
          .expect(label("Fichier de cookies (optionnel)"))
          .toHaveValue("/data/cookies.txt");

        yield* scene.click(role("checkbox", { name: "Playlist entière par défaut" }));
        yield* scene.select(label("Format audio par défaut"), "mp3");
        yield* scene.select(label("Format vidéo par défaut"), "mkv");
        yield* scene.click(role("button", { name: "Enregistrer les réglages" }));

        expect(actionSpy).toHaveBeenCalledWith({
          pluginId: "yt-dlp",
          action: "config",
          input: {
            patch: {
              audioFormat: "mp3",
              mediaMode: "audio",
              videoFormat: "mkv",
              playlist: false,
              embedMetadata: false,
              embedThumbnail: true,
              concurrency: 2,
              cookieFile: "/data/cookies.txt",
              proxy: null,
              retries: 5,
            },
          },
        });
        yield* scene.expect(text("Réglages enregistrés.")).toBeVisible;
        yield* scene.expect(label("Format audio")).toHaveValue("mp3");

        yield* scene.click(role("button", { name: "Audio + clip" }));
        yield* scene.expect(label("Format vidéo")).toHaveValue("mkv");
        yield* scene.select(label("Format vidéo"), "mp4");
        yield* scene.type(label("URL"), "https://example.org/watch?v=abc");
        yield* scene.expect(role("button", { name: "Télécharger" })).toBeEnabled;
        yield* scene.click(role("button", { name: "Télécharger" }));

        expect(actionSpy).toHaveBeenCalledWith({
          pluginId: "yt-dlp",
          action: "download",
          input: {
            url: "https://example.org/watch?v=abc",
            audioFormat: "mp3",
            mediaMode: "both",
            videoFormat: "mp4",
            playlist: false,
            embedMetadata: false,
            embedThumbnail: true,
          },
        });
        yield* scene.expect(text("Téléchargement lancé.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("yt-dlp plugin UI shows job progress, cancels a job and checks diagnostics", async () => {
  let jobs = { jobs: [runningJob], running: 1 };
  let cancelInput: unknown;
  const { actionSpy } = mockYtDlp({
    jobs: () => jobs,
    cancel: (input) => {
      cancelInput = input;
      jobs = { jobs: [], running: 0 };
      return { cancelled: true };
    },
    doctor: () => baseDoctor,
  });
  mockPluginList();

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(renderPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("25 %")).toBeVisible;
        yield* scene.expect(text("Bloqué ?")).toBeVisible;
        yield* scene.expect(text("https://example.org/watch?v=abc")).toBeVisible;
        yield* scene.click(role("button", { name: "Annuler" }));

        expect(cancelInput).toEqual({ jobId: "job-1" });
        yield* scene.expect(text("Aucun téléchargement pour l'instant.")).toBeVisible;
        yield* scene.expect(text("Téléchargement annulé.")).toBeVisible;

        yield* scene.click(role("button", { name: "Vérifier l'installation" }));
        yield* scene.expect(text("Prêt")).toBeVisible;
        yield* scene.expect(text("Python: 3.12.7")).toBeVisible;
        yield* scene.expect(text("yt-dlp: 2026.12.16")).toBeVisible;
        yield* scene.expect(text("ffmpeg: /usr/local/bin/ffmpeg")).toBeVisible;
        expect(actionSpy).toHaveBeenCalledWith({
          pluginId: "yt-dlp",
          action: "doctor",
          input: {},
        });
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("yt-dlp plugin UI surfaces plugin errors returned by actions", async () => {
  mockYtDlp({
    download: () => ({ error: "Trop de téléchargements simultanés.", code: "busy" }),
  });
  mockPluginList();

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(renderPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(label("Format audio")).toHaveValue("opus");
        yield* scene.type(label("URL"), "https://example.org/x");
        yield* scene.click(role("button", { name: "Télécharger" }));
        yield* scene.expect(text("Téléchargement impossible : Trop de téléchargements simultanés."))
          .toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("yt-dlp plugin UI disables saving when configuration cannot be loaded", async () => {
  mockYtDlp({
    config: () => ({ error: "uv introuvable", code: "uv_missing" }),
  });
  mockPluginList();

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(renderPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Impossible de charger les réglages yt-dlp.")).toBeVisible;
        yield* scene.expect(role("button", { name: "Enregistrer les réglages" })).toBeDisabled;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("yt-dlp plugin UI compacts long job lists, shows file basenames and clears finished history", async () => {
  const makeDoneJob = (index: number, files: ReadonlyArray<string>) => ({
    id: `done-${index}`,
    url: `https://example.org/watch?v=${index}`,
    state: "done" as const,
    startedAt: `2026-12-16T10:0${index}:00Z`,
    stalled: false,
    progress: null,
    files,
    error: null,
  });

  let jobsList = [
    makeDoneJob(1, [
      "/Users/clement/sonar/data/inbox/Track One [1].opus",
      "/Users/clement/sonar/data/inbox/Track One [1].mp4",
      "/Users/clement/sonar/data/inbox/Track Two [2].opus",
      "/Users/clement/sonar/data/inbox/Track Three [3].opus",
    ]),
    makeDoneJob(2, ["/Users/clement/sonar/data/inbox/Second [2].opus"]),
    makeDoneJob(3, []),
    makeDoneJob(4, []),
    makeDoneJob(5, []),
    makeDoneJob(6, []),
    makeDoneJob(7, []),
  ];

  const { actionSpy } = mockYtDlp({
    jobs: () => ({ jobs: jobsList, running: 0 }),
    clear: () => {
      const cleared = jobsList.length;
      jobsList = [];
      return { cleared };
    },
  });
  mockPluginList();

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(renderPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Track One [1].opus")).toBeVisible;
        yield* scene.expect(text("Track One [1].mp4")).toBeVisible;
        yield* scene.expect(text("Track Two [2].opus")).toBeAbsent;
        yield* scene.click(role("button", { name: "+2 autres" }));
        yield* scene.expect(text("Track Two [2].opus")).toBeVisible;
        yield* scene.expect(text("Track Three [3].opus")).toBeVisible;

        yield* scene.expect(text("https://example.org/watch?v=6")).toBeAbsent;
        yield* scene.click(role("button", { name: "Voir tout (7)" }));
        yield* scene.expect(text("https://example.org/watch?v=6")).toBeVisible;
        yield* scene.expect(text("https://example.org/watch?v=7")).toBeVisible;

        yield* scene.click(role("button", { name: "Effacer l'historique" }));
        expect(actionSpy).toHaveBeenCalledWith({
          pluginId: "yt-dlp",
          action: "clear",
          input: {},
        });
        yield* scene.expect(text("Historique effacé.")).toBeVisible;
        yield* scene.expect(text("Aucun téléchargement pour l'instant.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
