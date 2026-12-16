// @vitest-environment happy-dom
import { Effect } from "effect";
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

const streamripPlugin = {
  id: "streamrip",
  name: "Streamrip Downloader",
  version: "2.2.0",
  description: "Télécharge Qobuz, Tidal, Deezer et SoundCloud.",
  enabled: true,
  actions: [
    { name: "download", description: "Télécharge." },
    { name: "file", description: "Télécharge un fichier." },
    { name: "id", description: "Télécharge un identifiant." },
    { name: "lastfm", description: "Résout Last.fm." },
    { name: "search", description: "Cherche." },
    { name: "resolve", description: "Résout une URL." },
    { name: "repair", description: "Répare." },
    { name: "database", description: "Base." },
    { name: "downloaded", description: "Téléchargés." },
    { name: "failed", description: "Échecs." },
    { name: "sources", description: "Sources." },
    { name: "config", description: "Configuration." },
    { name: "login", description: "Connexion." },
  ],
};

const baseConfig = {
  downloadsFolder: "/music/streamrip",
  sourceSubdirectories: false,
  discSubdirectories: true,
  concurrency: true,
  maxConnections: 6,
  requestsPerMinute: 60,
  lowerQualityIfNotAvailable: true,
  defaultQuality: 2,
  conversion: { enabled: false, codec: "alac", samplingRate: 48000, bitDepth: 24 },
  artwork: {
    embed: true,
    embedSize: "large",
    embedMaxWidth: -1,
    saveArtwork: true,
    savedMaxWidth: -1,
  },
  filters: {
    extras: false,
    repeats: false,
    nonAlbums: false,
    features: false,
    nonStudioAlbums: false,
    nonRemaster: false,
  },
  lastfm: { source: "", fallbackSource: "" },
};

const baseSources = [
  { source: "qobuz", loggedIn: true },
  { source: "tidal", loggedIn: false },
  { source: "deezer", loggedIn: false },
  { source: "soundcloud", loggedIn: true },
];

const mockPluginList = () =>
  vi.spyOn(api.plugins, "list").mockResolvedValue({
    items: [streamripPlugin],
    total: 1,
    limit: 20,
    offset: 0,
  });

interface StreamripOverrides {
  readonly config?: () => unknown;
  readonly database?: () => unknown;
  readonly sources?: () => unknown;
  readonly download?: () => unknown;
  readonly login?: () => unknown;
  readonly repair?: () => unknown;
}

const mockStreamrip = (overrides: StreamripOverrides = {}) => {
  const actionSpy = vi.spyOn(api.plugins, "action").mockImplementation(async (request) => {
    if (request.pluginId !== "streamrip") return { ok: true, result: {} };
    switch (request.action) {
      case "config":
        return {
          ok: true,
          result: overrides.config === undefined ? { config: baseConfig } : overrides.config(),
        };
      case "database":
        return {
          ok: true,
          result:
            overrides.database === undefined
              ? { downloads: [], failed: [], quarantined: [] }
              : overrides.database(),
        };
      case "sources":
        return {
          ok: true,
          result: overrides.sources === undefined ? { sources: baseSources } : overrides.sources(),
        };
      case "download":
        return {
          ok: true,
          result:
            overrides.download === undefined
              ? {
                  url: "https://play.qobuz.com/album/1",
                  status: "done",
                  files: ["/music/streamrip/Album/01.flac"],
                  error: null,
                  source: "qobuz",
                  mediaType: "album",
                  id: "1",
                }
              : overrides.download(),
        };
      case "login":
        return {
          ok: true,
          result:
            overrides.login === undefined ? { source: "qobuz", loggedIn: true } : overrides.login(),
        };
      case "repair":
        return {
          ok: true,
          result:
            overrides.repair === undefined
              ? { repaired: 0, remaining: 0, results: [] }
              : overrides.repair(),
        };
      default:
        return { ok: true, result: {} };
    }
  });
  return { actionSpy };
};

const renderPage = () => h.div(PluginDetailPage({ pluginId: "streamrip" }), ToastRegion());

const rowOf = (root: ParentNode, source: string) => root.querySelector(`[data-source="${source}"]`);

test("streamrip plugin UI loads settings, saves defaults and downloads URLs", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { actionSpy } = mockStreamrip();
        mockPluginList();

        const scene = yield* Scene.make(renderPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Télécharger de la musique")).toBeVisible;
        yield* scene.expect(label("URLs (une par ligne)")).toHaveValue("");
        yield* scene.expect(role("button", { name: "Télécharger" })).toBeDisabled;
        yield* scene.expect(label("Dossier de téléchargement")).toHaveValue("/music/streamrip");
        yield* scene.expect(label("Qualité par défaut")).toHaveValue("2");
        yield* scene.expect(label("Codec de conversion")).toHaveValue("alac");
        yield* scene.expect(label("Connexions simultanées")).toHaveValue("6");
        yield* scene.expect(label("Requêtes par minute")).toHaveValue("60");

        yield* scene.type(label("Dossier de téléchargement"), "/music/new");
        yield* scene.select(label("Qualité par défaut"), "4");
        yield* scene.select(label("Codec de conversion"), "flac");
        yield* scene.click(role("checkbox", { name: "Convertir avant d'écrire" }));
        yield* scene.click(role("checkbox", { name: "Pochette intégrée par défaut" }));
        yield* scene.click(role("checkbox", { name: "Inclure les extras" }));
        yield* scene.click(role("button", { name: "Enregistrer les réglages" }));

        expect(actionSpy).toHaveBeenCalledWith({
          pluginId: "streamrip",
          action: "config",
          input: {
            patch: {
              downloadsFolder: "/music/new",
              defaultQuality: 4,
              conversion: { enabled: true, codec: "flac", samplingRate: 48000, bitDepth: 24 },
              artwork: {
                embed: false,
                embedSize: "large",
                embedMaxWidth: -1,
                saveArtwork: true,
                savedMaxWidth: -1,
              },
              filters: {
                extras: true,
                repeats: false,
                nonAlbums: false,
                features: false,
                nonStudioAlbums: false,
                nonRemaster: false,
              },
              lastfm: { source: "", fallbackSource: "" },
              concurrency: true,
              maxConnections: 6,
              requestsPerMinute: 60,
              lowerQualityIfNotAvailable: true,
            },
          },
        });
        yield* scene.expect(text("Réglages enregistrés.")).toBeVisible;

        yield* scene.type(
          label("URLs (une par ligne)"),
          "https://play.qobuz.com/album/1\nhttps://www.last.fm/playlist/2",
        );
        yield* scene.select(label("Qualité (surcharge)"), "3");
        yield* scene.select(label("Codec (surcharge)"), "flac");
        yield* scene.select(label("Source Last.fm"), "qobuz");
        yield* scene.select(label("Source de repli"), "deezer");
        yield* scene.click(role("button", { name: "Télécharger" }));

        expect(actionSpy).toHaveBeenCalledWith({
          pluginId: "streamrip",
          action: "download",
          input: {
            urls: ["https://play.qobuz.com/album/1", "https://www.last.fm/playlist/2"],
            quality: 3,
            codec: "flac",
            source: "qobuz",
            fallbackSource: "deezer",
          },
        });
        yield* scene.expect(text("Dernier téléchargement")).toBeVisible;
        yield* scene.expect(text("/music/streamrip/Album/01.flac")).toBeVisible;
        yield* scene.expect(text("Téléchargement terminé.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("streamrip plugin UI checks sources, validates login fields and saves credentials", async () => {
  let sources = [...baseSources];
  mockStreamrip({
    sources: () => ({ sources }),
    login: () => {
      sources = sources.map((entry) =>
        entry.source === "deezer" ? { ...entry, loggedIn: true } : entry,
      );
      return { source: "deezer", loggedIn: true };
    },
  });
  mockPluginList();

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(renderPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.click(role("button", { name: "Vérifier les sources" }));
        expect(rowOf(scene.root, "qobuz")?.getAttribute("data-status")).toBe("connected");
        expect(rowOf(scene.root, "deezer")?.getAttribute("data-status")).toBe("disconnected");
        expect(rowOf(scene.root, "soundcloud")?.getAttribute("data-status")).toBe("connected");
        yield* scene.type(label("Email ou identifiant Qobuz"), "a@b.c");
        yield* scene.expect(role("button", { name: "Vérifier / enregistrer" })).toBeDisabled;
        yield* scene.expect(
          text(
            "Renseigne tous les champs ou laisse-les vides pour vérifier la connexion enregistrée.",
          ),
        ).toBeVisible;
        yield* scene.select(label("Source"), "deezer");
        yield* scene.type(label("ARL Deezer"), "cookie-arl");
        yield* scene.click(role("button", { name: "Vérifier / enregistrer" }));
        yield* scene.expect(text("Connecté à Deezer.")).toBeVisible;
        yield* scene.expect(label("ARL Deezer")).toHaveValue("");
        yield* scene.settle;
        expect(rowOf(scene.root, "deezer")?.getAttribute("data-status")).toBe("connected");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("streamrip plugin UI shows database rows, repairs failures and surfaces plugin errors", async () => {
  let failed = [{ source: "qobuz", mediaType: "album", id: "42" }];
  const { actionSpy } = mockStreamrip({
    database: () => ({ downloads: [], failed, quarantined: [] }),
    repair: () => {
      failed = [];
      return { repaired: 1, remaining: 0, results: [] };
    },
    download: () => ({ error: "Provider unavailable" }),
  });
  mockPluginList();

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(renderPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Échecs (1)")).toBeVisible;
        yield* scene.expect(text("Qobuz · album · 42")).toBeVisible;
        yield* scene.click(role("button", { name: "Réessayer les échecs" }));
        expect(actionSpy).toHaveBeenCalledWith({
          pluginId: "streamrip",
          action: "repair",
          input: {},
        });
        yield* scene.expect(text("1 réparé(s), 0 restant(s).")).toBeVisible;
        yield* scene.expect(text("Échecs (0)")).toBeVisible;

        yield* scene.type(label("URLs (une par ligne)"), "https://play.qobuz.com/album/1");
        yield* scene.click(role("button", { name: "Télécharger" }));
        yield* scene.expect(text("Téléchargement impossible : Provider unavailable")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("streamrip plugin UI disables saving when configuration cannot load", async () => {
  mockStreamrip({
    config: () => ({ error: "EACCES: state.json" }),
  });
  mockPluginList();

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(renderPage(), {
          layers: [QueryClient.layer, toastsLayer],
        });

        yield* scene.expect(text("Impossible de charger les réglages streamrip.")).toBeVisible;
        yield* scene.expect(role("button", { name: "Enregistrer les réglages" })).toBeDisabled;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
