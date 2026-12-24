// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Route, Router, RouterView } from "sigil/router";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { loginRoute, rootRoute, settingsRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { session } from "../lib/session.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import { SettingsPage } from "./settings-page.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const recordingToasts = () => {
  const shown: Array<ToastOptions> = [];
  const layer = Layer.succeed(Toasts, {
    show: (options) =>
      Effect.sync(() => {
        shown.push(options);
        return `toast-${shown.length}`;
      }),
    close: () => Effect.void,
    runAction: () => Effect.void,
    forget: () => Effect.void,
    entries: Stream.empty,
    actionLabels: Stream.empty,
  });
  return { shown, layer };
};

const scrobblingStatus = {
  enabled: true,
  lastfmConnected: false,
  listenbrainzConnected: false,
  pendingScrobbles: 0,
};

const subsonicSettings = {
  configured: false,
  username: "owner",
  restPath: "/rest" as const,
  createdAt: null,
};

const stubBaseSettingsApis = () => {
  vi.spyOn(api.scrobbles, "settings").mockResolvedValue(scrobblingStatus);
  vi.spyOn(api.scrobbles, "services").mockResolvedValue({ items: [] });
  vi.spyOn(api.system, "version").mockResolvedValue({
    version: "1.2.3",
    commit: "",
    builtAt: "",
    contract: "v1",
  });
  vi.spyOn(api.subsonic, "settings").mockResolvedValue(subsonicSettings);
  vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [] });
  vi.spyOn(api.security, "events").mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 });
  vi.spyOn(api.security, "alerts").mockResolvedValue({ events: [], expiringTokens: [] });
  vi.spyOn(api.security, "serverKey").mockResolvedValue({
    configured: false,
    access: "off",
    maxAccess: "off",
  });
  vi.spyOn(api.users, "list").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.library, "paths").mockResolvedValue({
    inboxDir: "/data/inbox",
    libraryDir: "/data/library",
    folders: [],
    pinned: { inboxDir: false, libraryDir: false, folders: false },
  });
  vi.spyOn(api.integrations, "status").mockResolvedValue({
    lidarr: {
      state: "unconfigured",
      url: null,
      version: null,
      rootFolder: null,
      detail: null,
      pinned: false,
      qualityProfileId: 0,
      metadataProfileId: 0,
      qualityProfiles: [],
      metadataProfiles: [],
      profilesPinned: false,
    },
    lastfm: { configured: false, pinned: false },
    discogs: { configured: false, pinned: false },
    search: { providers: ["deezer", "musicbrainz"], musicbrainzContact: "", pinned: false },
    listenbrainz: {
      apiUrl: "https://api.listenbrainz.org",
      labsUrl: "https://labs.api.listenbrainz.org",
      recommendationsEnabled: true,
      pinned: false,
    },
    lyrics: { online: true, pinned: false },
  });
  vi.spyOn(api.federation, "get").mockResolvedValue({
    serverId: "01a24381-0000-7000-8000-000000000099",
    grants: [],
    peers: [],
  });
};

const makeSettingsScene = (toastsLayer: Layer.Layer<Toasts>) =>
  Scene.make(RouterView(), {
    url: "/settings",
    layers: [
      QueryClient.layer,
      toastsLayer,
      Router.layer({
        root: rootRoute,
        pages: [
          Route.page(loginRoute, () => h.div("Login")),
          Route.page(settingsRoute, () => SettingsPage()),
        ],
      }),
    ],
  });

test("settings: shows Account, Playback, Scrobble, Library, Extensions, About and handles Last.fm unavailable", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        stubBaseSettingsApis();
        vi.spyOn(api.scrobbles, "lastfmStart").mockRejectedValue(
          new SonarApiError({
            status: 503,
            code: "lastfm_not_configured",
            detail: "not configured",
            problem: {},
          }),
        );
        const toasts = recordingToasts();

        const scene = yield* makeSettingsScene(toasts.layer);

        yield* scene.expect(role("heading", { name: "Compte" })).toBeVisible;
        yield* scene.expect(text("Tu n'es pas connecté sur cet appareil.")).toBeVisible;
        yield* scene.expect(role("heading", { name: "Lecture" })).toBeVisible;
        yield* scene.expect(text("File d'attente")).toBeAbsent;
        yield* scene.expect(role("heading", { name: "Bibliothèque" })).toBeVisible;
        yield* scene.expect(text("Hors-ligne")).toBeVisible;
        yield* scene.expect(role("heading", { name: "Extensions" })).toBeVisible;
        yield* scene.expect(role("heading", { name: "À propos" })).toBeVisible;
        yield* scene.expect(text("v1.2.3")).toBeVisible;

        yield* scene.click(role("button", { name: "Connecter Last.fm" }));
        yield* scene.expect(text("Last.fm n'est pas configuré sur ce serveur.")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings: ListenBrainz token validates empty/spaces and saves trimmed token with toast", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        stubBaseSettingsApis();
        const updateSpy = vi
          .spyOn(api.scrobbles, "updateSettings")
          .mockResolvedValue(scrobblingStatus);
        const toasts = recordingToasts();

        const scene = yield* makeSettingsScene(toasts.layer);

        yield* scene.click(role("button", { name: "Enregistrer" }));
        expect(updateSpy).not.toHaveBeenCalled();
        yield* scene.expect(text("Colle ton jeton ListenBrainz.")).toBeVisible;
        yield* scene.expect(label("Jeton ListenBrainz")).toHaveAttribute("aria-invalid", "true");
        yield* scene
          .expect(label("Jeton ListenBrainz"))
          .toHaveAttribute("aria-describedby", "listenbrainz-hint listenbrainz-token-error");

        yield* scene.type(label("Jeton ListenBrainz"), " lb-token ");
        yield* scene.click(role("button", { name: "Enregistrer" }));
        expect(updateSpy).toHaveBeenCalledWith({ listenbrainzToken: "lb-token" });
        yield* scene.expect(label("Jeton ListenBrainz")).toHaveValue("");
        expect(toasts.shown).toEqual([{ message: "Réglage enregistré.", tone: "success" }]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings: search filters sections and supports clear and empty-state reset", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        stubBaseSettingsApis();
        const toasts = recordingToasts();

        const scene = yield* makeSettingsScene(toasts.layer);
        const searchBox = role("searchbox", { name: "Rechercher un réglage" });

        yield* scene.type(searchBox, "lastfm");
        yield* scene.expect(text("1 réglage trouvé")).toBeVisible;
        yield* scene.expect(role("heading", { name: "Last.fm" })).toBeVisible;
        yield* scene.expect(role("heading", { name: "ListenBrainz" })).toBeAbsent;
        yield* scene.expect(role("heading", { name: "Compte" })).toBeAbsent;

        yield* scene.type(searchBox, "inexistant-xyz");
        yield* scene.expect(text("Aucun réglage ne correspond à « inexistant-xyz ».")).toBeVisible;

        yield* scene.click(role("button", { name: "Afficher tous les réglages" }));
        yield* scene.expect(role("heading", { name: "Compte" })).toBeVisible;
        yield* scene.expect(role("heading", { name: "Lecture" })).toBeVisible;
        yield* scene.expect(role("heading", { name: "Bibliothèque" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings: searching for a Subsonic client keeps Account without the sign-in row", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        stubBaseSettingsApis();
        const toasts = recordingToasts();

        const scene = yield* makeSettingsScene(toasts.layer);
        yield* scene.type(role("searchbox", { name: "Rechercher un réglage" }), "symfonium");

        yield* scene.expect(text("1 réglage trouvé")).toBeVisible;
        yield* scene.expect(role("heading", { name: "Compte" })).toBeVisible;
        yield* scene.expect(text("Tu n'es pas connecté sur cet appareil.")).toBeAbsent;
        yield* scene.expect(role("heading", { name: "Lecture" })).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings: owner sees Family, imports, export and signed-in state", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        stubBaseSettingsApis();
        vi.spyOn(session, "changes", "get").mockReturnValue(
          Stream.make({
            user: {
              id: "u-1",
              username: "owner",
              displayName: "Owner",
              role: "owner",
              createdAt: "2026-01-01T00:00:00Z",
              lastSeenAt: null,
              scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
            },
            ready: true,
            version: 1,
          }),
        );
        const exportSpy = vi.spyOn(api.library, "export").mockResolvedValue({
          exportedAt: "2026-12-04T00:00:00Z",
          version: 1,
          facets: [],
          tags: [],
          tracks: [],
          assertions: [],
          playlists: [],
          views: [],
        });
        const toasts = recordingToasts();

        const scene = yield* makeSettingsScene(toasts.layer);

        yield* scene.expect(text("Connecté en tant que owner")).toBeVisible;
        yield* scene.expect(role("button", { name: "Se déconnecter" })).toBeVisible;
        yield* scene.expect(role("heading", { name: "Famille" })).toBeVisible;
        yield* scene.expect(role("button", { name: "Exporter" })).toBeVisible;

        yield* scene.click(role("button", { name: "Exporter" }));
        expect(exportSpy).toHaveBeenCalledTimes(1);
        expect(toasts.shown).toEqual([{ message: "Export téléchargé.", tone: "success" }]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings: shows scrobbling last error, retries pending plays, and links owner to Last.fm config", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        stubBaseSettingsApis();
        vi.spyOn(session, "changes", "get").mockReturnValue(
          Stream.make({
            user: {
              id: "u-1",
              username: "owner",
              displayName: "Owner",
              role: "owner",
              createdAt: "2026-01-01T00:00:00Z",
              lastSeenAt: null,
              scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
            },
            ready: true,
            version: 1,
          }),
        );
        vi.spyOn(api.scrobbles, "settings").mockResolvedValue({
          ...scrobblingStatus,
          pendingScrobbles: 2,
          lastError: "ListenBrainz HTTP 503",
        });
        const retrySpy = vi
          .spyOn(api.scrobbles, "retryPending")
          .mockResolvedValue({ delivered: 2, failed: 0 });
        vi.spyOn(api.scrobbles, "lastfmStart").mockRejectedValue(
          new SonarApiError({
            status: 503,
            code: "lastfm_not_configured",
            detail: "not configured",
            problem: {},
          }),
        );
        const toasts = recordingToasts();

        const scene = yield* makeSettingsScene(toasts.layer);

        yield* scene.expect(text("Dernière erreur : ListenBrainz HTTP 503")).toBeVisible;
        yield* scene.click(role("button", { name: "Relancer l'envoi" }));
        expect(retrySpy).toHaveBeenCalledTimes(1);
        expect(toasts.shown).toEqual([{ message: "2 écoute(s) envoyée(s).", tone: "success" }]);

        yield* scene.click(role("button", { name: "Connecter Last.fm" }));
        yield* scene.expect(role("link", { name: "Configurer les clés Last.fm du serveur" }))
          .toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
