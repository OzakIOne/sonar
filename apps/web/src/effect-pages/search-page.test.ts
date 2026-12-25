// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect, Option, type Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Outlet, Route, Router } from "sigil/router";
import { role, Scene, SceneError, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { pluginRoute, rootRoute, searchRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { Toasts, toastsLayer } from "../lib/toast.ts";
import { SearchPage } from "./search-page.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const artistId = "00000000-0000-4000-8000-0000000000a1";
const albumId = "00000000-0000-4000-8000-0000000000b1";
const trackId = "00000000-0000-4000-8000-0000000000c1";
const tagId = "00000000-0000-4000-8000-0000000000d1";

const artist = {
  id: artistId,
  name: "Daft Punk",
  sortName: "Daft Punk",
  mbid: null,
  imageId: null,
  trackCount: 1,
  albumCount: 1,
  addedAt: "2026-01-01T00:00:00Z",
};

const album = {
  id: albumId,
  title: "Discovery",
  sortTitle: "Discovery",
  year: 2001,
  releaseDate: null,
  releaseType: "album" as const,
  mbid: null,
  coverId: null,
  trackCount: 1,
  durationMs: 320_000,
  addedAt: "2026-01-01T00:00:00Z",
  artists: [{ id: artistId, name: "Daft Punk" }],
};

const track = {
  id: trackId,
  title: "One More Time",
  albumId,
  albumTitle: "Discovery",
  coverId: null,
  artists: [{ id: artistId, name: "Daft Punk" }],
  trackNo: 1,
  discNo: 1,
  durationMs: 320_000,
  addedAt: "2026-01-01T00:00:00Z",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "daft-punk/discovery/01.flac",
  format: "flac" as const,
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: [],
};

const tag = {
  id: tagId,
  facet: "genre" as const,
  slug: "french-house",
  name: "French house",
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: [],
  aliases: [],
  createdAt: "2026-01-01T00:00:00Z",
};

const page = <Item>(items: Array<Item>) => ({ items, total: items.length, limit: 12, offset: 0 });

const localResults = {
  query: "daft punk",
  topResult: { type: "artist" as const, id: artistId },
  tracks: page([track]),
  albums: page([album]),
  artists: page([artist]),
  tags: page([tag]),
};

const deezerResults = {
  query: "daft punk",
  provider: "deezer" as const,
  tracks: [
    {
      provider: "deezer" as const,
      providerId: "3135556",
      title: "Harder, Better, Faster, Stronger",
      artists: ["Daft Punk"],
      album: "Discovery",
      durationMs: 224_000,
      isrc: null,
      url: "https://www.deezer.com/track/3135556",
      coverUrl: null,
      ownedId: null,
      acquisition: { via: "streamrip" as const, reference: "https://www.deezer.com/track/3135556" },
    },
  ],
  albums: [
    {
      provider: "deezer" as const,
      providerId: "302127",
      title: "Discovery",
      artists: ["Daft Punk"],
      year: null,
      releaseType: "album",
      trackCount: 14,
      url: "https://www.deezer.com/album/302127",
      coverUrl: null,
      ownedId: albumId,
      acquisition: { via: "streamrip" as const, reference: "https://www.deezer.com/album/302127" },
    },
  ],
  artists: [],
};

const musicbrainzResults = {
  query: "daft punk",
  provider: "musicbrainz" as const,
  tracks: [],
  albums: [
    {
      provider: "musicbrainz" as const,
      providerId: "48117b82-8c4c-4f56-8b8a-4d3c8e1c2d9f",
      title: "Homework",
      artists: ["Daft Punk"],
      year: 1997,
      releaseType: "album",
      trackCount: null,
      url: "https://musicbrainz.org/release-group/48117b82-8c4c-4f56-8b8a-4d3c8e1c2d9f",
      coverUrl: null,
      ownedId: null,
      acquisition: { via: "lidarr" as const, reference: "48117b82-8c4c-4f56-8b8a-4d3c8e1c2d9f" },
    },
  ],
  artists: [],
};

const unavailable = (code: string) =>
  new SonarApiError({ status: 503, code, detail: "", problem: null });

type ToastScene = Scene.Scene<Toasts | Router | Scope.Scope>;

const collectToasts = (scene: ToastScene) => {
  const shown: Array<{ readonly message: string; readonly tone: string }> = [];
  return scene
    .run(
      Toasts.use((toasts) =>
        Effect.forkScoped(
          Stream.runForEach(toasts.entries, (entries) =>
            Effect.sync(() => {
              for (const entry of entries) {
                if (!shown.some((seen) => seen.message === entry.message)) {
                  shown.push({ message: entry.message, tone: entry.tone });
                }
              }
            }),
          ),
        ),
      ),
    )
    .pipe(Effect.as(shown));
};

const routerLayer = () =>
  Router.layer({
    root: rootRoute,
    pages: [
      Route.page(rootRoute, () => Outlet()),
      Route.page(searchRoute, () => null),
      Route.page(pluginRoute, () => null),
    ],
  });

const runScene = (body: (scene: ToastScene) => Effect.Effect<void, SceneError>) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(SearchPage({ q: "daft punk" }), {
          url: "/search?q=daft%20punk",
          layers: [QueryClient.layer, toastsLayer, routerLayer()],
        });
        yield* body(scene);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );

test("search page: top result, local sections and see-all links", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  vi.spyOn(api.library, "searchRemote").mockResolvedValue(deezerResults);

  await runScene((scene) =>
    Effect.gen(function* () {
      yield* scene.expect(role("region", { name: "Meilleur résultat" })).toBeVisible;
      expect(scene.root.querySelector(".top-result a")?.getAttribute("href")).toBe(
        `/artists/${artistId}`,
      );
      yield* scene.expect(role("button", { name: "Lire One More Time" })).toBeVisible;
      yield* scene
        .expect(role("link", { name: "French house" }))
        .toHaveAttribute("href", `/library?tagId=${tagId}`);
      const seeAll = Array.from(scene.root.querySelectorAll("a"))
        .filter((link) => link.textContent === "Tout voir")
        .map((link) => link.getAttribute("href"));
      expect(seeAll).toEqual([
        "/library?q=daft+punk",
        "/albums?q=daft+punk",
        "/artists?q=daft+punk",
        "/tags?q=daft+punk",
      ]);
    }),
  );
});

test("search page: a local track opens the same action menu as the library", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  vi.spyOn(api.library, "searchRemote").mockResolvedValue(deezerResults);

  await runScene((scene) =>
    Effect.gen(function* () {
      yield* scene.click(role("button", { name: "Plus d'actions pour One More Time" }));
      yield* scene.expect(role("menu")).toBeVisible;
    }),
  );
});

test("search page: only the active tab queries, arrows switch tabs, disabled keeps the rest", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  const remote = vi
    .spyOn(api.library, "searchRemote")
    .mockImplementation(async (query) =>
      query.provider === "deezer"
        ? deezerResults
        : Promise.reject(unavailable("provider_disabled")),
    );

  await runScene((scene) =>
    Effect.gen(function* () {
      const deezerTab = role("tab", { name: "Deezer" });
      yield* scene.expect(deezerTab).toHaveAttribute("aria-selected", "true");
      yield* scene.expect(text("Harder, Better, Faster, Stronger")).toBeVisible;
      expect(remote.mock.calls.map(([query]) => query.provider)).toEqual(["deezer"]);
      yield* scene
        .expect(role("link", { name: "Dans ta bibliothèque" }))
        .toHaveAttribute("href", `/albums/${albumId}`);

      yield* scene.press("ArrowRight", deezerTab);
      yield* scene
        .expect(role("tab", { name: "MusicBrainz" }))
        .toHaveAttribute("aria-selected", "true");
      yield* scene.expect(role("tab", { name: "MusicBrainz" })).toBeFocused;
      yield* scene.expect(text("Ce service est désactivé sur ce serveur.")).toBeVisible;
      yield* scene.expect(role("region", { name: "Meilleur résultat" })).toBeVisible;
      expect(remote.mock.calls.map(([query]) => query.provider)).toEqual(["deezer", "musicbrainz"]);
    }),
  );
});

test("search page: an unreachable service shows the unavailable message", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  vi.spyOn(api.library, "searchRemote").mockRejectedValue(unavailable("provider_unavailable"));

  await runScene((scene) =>
    scene.expect(text("Service indisponible pour le moment.")).toBeVisible.pipe(Effect.asVoid),
  );
});

const streamripWith = (options: { readonly arl: string | null; readonly download: unknown }) =>
  vi.spyOn(api.plugins, "action").mockImplementation(async (request) => ({
    ok: true,
    result:
      request.action === "config"
        ? { config: { deezer: options.arl === null ? null : { arl: options.arl } } }
        : options.download,
  }));

test("search page: Acquérir sends a Deezer link to streamrip", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  vi.spyOn(api.library, "searchRemote").mockResolvedValue(deezerResults);
  const action = streamripWith({
    arl: "***",
    download: {
      url: "https://www.deezer.com/track/3135556",
      status: "done",
      files: [],
      error: null,
    },
  });

  await runScene((scene) =>
    Effect.gen(function* () {
      const shown = yield* collectToasts(scene);
      yield* scene.click(role("button", { name: "Acquérir Harder, Better, Faster, Stronger" }));
      expect(action).toHaveBeenCalledWith({
        pluginId: "streamrip",
        action: "download",
        input: { urls: ["https://www.deezer.com/track/3135556"] },
      });
      expect(shown).toContainEqual({ message: "Demande envoyée.", tone: "success" });
    }),
  );
});

test("search page: a streamrip failure names the cause and opens the streamrip settings", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  vi.spyOn(api.library, "searchRemote").mockResolvedValue(deezerResults);
  streamripWith({
    arl: "***",
    download: { url: "", status: "failed", files: [], error: "Deezer rejected the ARL cookie" },
  });

  await runScene((scene) =>
    Effect.gen(function* () {
      const shown = yield* collectToasts(scene);
      yield* scene.click(role("button", { name: "Acquérir Harder, Better, Faster, Stronger" }));
      expect(shown).toContainEqual({
        message: "Streamrip n’a pas pu télécharger : Deezer rejected the ARL cookie",
        tone: "danger",
      });
      const location = yield* scene.run(
        Effect.gen(function* () {
          const toasts = yield* Toasts;
          const labels = yield* Stream.runHead(toasts.actionLabels);
          const configure = labels.pipe(
            Option.flatMap((entries) => Option.fromNullishOr(entries[0])),
          );
          if (Option.isSome(configure)) yield* toasts.runAction(configure.value.id);
          const router = yield* Router;
          return router.location().pathname;
        }),
      );
      expect(location).toBe("/plugins/streamrip");
    }),
  );
});

test("search page: Acquérir without a Deezer cookie opens the streamrip settings", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  vi.spyOn(api.library, "searchRemote").mockResolvedValue(deezerResults);
  const action = streamripWith({ arl: "", download: null });

  await runScene((scene) =>
    Effect.gen(function* () {
      const shown = yield* collectToasts(scene);
      yield* scene.click(role("button", { name: "Acquérir Harder, Better, Faster, Stronger" }));
      expect(shown).toContainEqual({
        message:
          "Deezer n’est pas encore connecté : colle ton cookie ARL dans Streamrip pour acquérir.",
        tone: "neutral",
      });
      expect(action.mock.calls.map(([request]) => request.action)).toEqual(["config"]);
      const location = yield* scene.run(
        Effect.gen(function* () {
          const router = yield* Router;
          return router.location().pathname;
        }),
      );
      expect(location).toBe("/plugins/streamrip");
    }),
  );
});

test("search page: Acquérir without Lidarr names the server settings to fill", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  vi.spyOn(api.library, "searchRemote").mockImplementation(async (query) =>
    query.provider === "deezer" ? deezerResults : musicbrainzResults,
  );
  vi.spyOn(api.acquisition, "create").mockRejectedValue(
    new SonarApiError({
      status: 503,
      code: "provider_unavailable",
      detail: "lidarr is not configured",
      problem: null,
    }),
  );

  await runScene((scene) =>
    Effect.gen(function* () {
      const shown = yield* collectToasts(scene);
      yield* scene.click(role("tab", { name: "MusicBrainz" }));
      yield* scene.click(role("button", { name: "Acquérir Homework" }));
      expect(shown).toContainEqual({
        message:
          "Lidarr n’est pas configuré ou ne répond pas : renseigne SONAR_LIDARR_URL et SONAR_LIDARR_API_KEY sur le serveur.",
        tone: "danger",
      });
    }),
  );
});

test("search page: Acquérir through Lidarr explains that only the owner may acquire", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  vi.spyOn(api.library, "searchRemote").mockImplementation(async (query) =>
    query.provider === "deezer" ? deezerResults : musicbrainzResults,
  );
  const create = vi
    .spyOn(api.acquisition, "create")
    .mockRejectedValue(
      new SonarApiError({ status: 403, code: "forbidden", detail: "", problem: null }),
    );

  await runScene((scene) =>
    Effect.gen(function* () {
      const shown = yield* collectToasts(scene);
      yield* scene.click(role("tab", { name: "MusicBrainz" }));
      yield* scene.click(role("button", { name: "Acquérir Homework" }));
      expect(create).toHaveBeenCalledWith({
        provider: "lidarr",
        providerId: "48117b82-8c4c-4f56-8b8a-4d3c8e1c2d9f",
      });
      expect(shown).toContainEqual({
        message: "Seul le propriétaire du serveur peut acquérir de la musique.",
        tone: "danger",
      });
    }),
  );
});

test("search page: filter bar adds tags/quick filters, shows removable chips and strips filters for remote search", async () => {
  const localSpy = vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  const remoteSpy = vi.spyOn(api.library, "searchRemote").mockResolvedValue(deezerResults);
  vi.spyOn(api.tags, "list").mockResolvedValue({
    items: [tag],
    total: 1,
    limit: 200,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(SearchPage({ q: "daft punk genre:french-house" }), {
          url: "/search?q=daft%20punk%20genre%3Afrench-house",
          layers: [QueryClient.layer, toastsLayer, routerLayer()],
        });

        yield* scene.expect(role("button", { name: "Retirer genre:french-house" })).toBeVisible;
        expect(localSpy).toHaveBeenCalledWith({
          q: "daft punk genre:french-house",
          limit: 12,
        });
        expect(remoteSpy).toHaveBeenCalledWith({
          q: "daft punk",
          provider: "deezer",
          limit: 10,
        });

        yield* scene.click(role("button", { name: "Favoris" }));
        const afterFav = yield* scene.run(
          Effect.gen(function* () {
            const router = yield* Router;
            return router.location().search;
          }),
        );
        expect(new URLSearchParams(afterFav).get("q")).toBe(
          "daft punk genre:french-house is:favorite",
        );

        yield* scene.click(role("button", { name: "Retirer genre:french-house" }));
        const afterRemove = yield* scene.run(
          Effect.gen(function* () {
            const router = yield* Router;
            return router.location().search;
          }),
        );
        expect(new URLSearchParams(afterRemove).get("q")).toBe("daft punk");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("search page: filter-only query skips remote search", async () => {
  vi.spyOn(api.library, "search").mockResolvedValue(localResults);
  const remoteSpy = vi.spyOn(api.library, "searchRemote").mockResolvedValue(deezerResults);

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(SearchPage({ q: "tag:french-house" }), {
          url: "/search?q=tag%3Afrench-house",
          layers: [QueryClient.layer, toastsLayer, routerLayer()],
        });

        yield* scene.expect(role("button", { name: "Retirer tag:french-house" })).toBeVisible;
        yield* scene.expect(text("Ailleurs")).toBeAbsent;
        expect(remoteSpy).not.toHaveBeenCalled();
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
