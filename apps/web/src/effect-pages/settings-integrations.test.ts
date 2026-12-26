// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import type { IntegrationsStatus } from "./schemas.ts";
import { SettingsIntegrations } from "./settings-integrations.ts";

const t = createTranslator("fr");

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

const connected: typeof IntegrationsStatus.Type = {
  lidarr: {
    state: "ok",
    url: "http://lidarr.lan:8686/",
    version: "3.1.6.4877",
    rootFolder: "/music",
    detail: null,
    pinned: false,
    qualityProfileId: 1,
    metadataProfileId: 2,
    qualityProfiles: [
      { id: 1, name: "Lossless" },
      { id: 2, name: "Standard" },
    ],
    metadataProfiles: [
      { id: 1, name: "Standard" },
      { id: 2, name: "All releases" },
    ],
    profilesPinned: false,
  },
  lastfm: { configured: false, pinned: false },
  discogs: { configured: false, pinned: false },
  search: {
    providers: ["deezer", "musicbrainz"],
    musicbrainzContact: "",
    pinned: false,
  },
  listenbrainz: {
    apiUrl: "https://api.listenbrainz.org",
    labsUrl: "https://labs.api.listenbrainz.org",
    recommendationsEnabled: true,
    pinned: false,
  },
  lyrics: {
    online: true,
    pinned: false,
  },
};

test("settings-integrations: shows Lidarr details, profiles, and all external services", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockResolvedValue(connected);
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.expect(text(t("settings.integrations.ok"))).toBeVisible;
        yield* scene.expect(text("http://lidarr.lan:8686/")).toBeAbsent;
        yield* scene.expect(text(t("settings.integrations.searchTitle"))).toBeVisible;
        yield* scene.expect(text(t("settings.integrations.listenbrainzTitle"))).toBeVisible;
        yield* scene.expect(text(t("settings.integrations.lyricsTitle"))).toBeVisible;

        const lidarrToggle = role("button", { name: /^Lidarr/ });
        yield* scene.expect(lidarrToggle).toHaveAttribute("aria-expanded", "false");
        yield* scene.click(lidarrToggle);
        yield* scene.expect(lidarrToggle).toHaveAttribute("aria-expanded", "true");
        yield* scene.expect(text("http://lidarr.lan:8686/")).toBeVisible;
        yield* scene.expect(text("3.1.6.4877")).toBeVisible;
        yield* scene.expect(text("/music")).toBeVisible;
        yield* scene.expect(label(t("settings.integrations.qualityProfile"))).toHaveValue("1");
        yield* scene.expect(label(t("settings.integrations.metadataProfile"))).toHaveValue("2");
        yield* scene.expect(text(t("settings.integrations.lidarrSetup"))).toBeAbsent;

        yield* scene.click(role("button", { name: /^Last\.fm/ }));
        yield* scene.expect(text(t("settings.integrations.lastfmSetup"))).toBeVisible;

        yield* scene.click(lidarrToggle);
        yield* scene.expect(lidarrToggle).toHaveAttribute("aria-expanded", "false");
        yield* scene.expect(text("http://lidarr.lan:8686/")).toBeAbsent;
      }),
    ).pipe(Effect.provide([TestClock.layer(), recordingToasts().layer])),
  );
});

test("settings-integrations: rechecks an unreachable Lidarr on demand", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const status = vi
          .spyOn(api.integrations, "status")
          .mockResolvedValueOnce({
            ...connected,
            lidarr: {
              ...connected.lidarr,
              state: "unreachable",
              version: null,
              rootFolder: null,
              detail: "Lidarr returned HTTP 401",
              qualityProfiles: [],
              metadataProfiles: [],
            },
          })
          .mockResolvedValue(connected);
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.expect(text(t("settings.integrations.unreachable"))).toBeVisible;
        yield* scene.click(role("button", { name: /^Lidarr/ }));
        yield* scene.expect(text("Lidarr returned HTTP 401")).toBeVisible;
        yield* scene.click(role("button", { name: t("settings.integrations.recheck") }));
        yield* scene.expect(text(t("settings.integrations.ok"))).toBeVisible;
        expect(status).toHaveBeenCalledTimes(2);
      }),
    ).pipe(Effect.provide([TestClock.layer(), recordingToasts().layer])),
  );
});

test("settings-integrations: saves Lidarr typed in the form without echoing the key", async () => {
  const toasts = recordingToasts();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockResolvedValue({
          ...connected,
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
          lastfm: { configured: true, pinned: true },
        });
        const update = vi
          .spyOn(api.integrations, "updateLidarr")
          .mockResolvedValue({ ...connected, lastfm: { configured: true, pinned: true } });
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.click(role("button", { name: /^Lidarr/ }));
        yield* scene.click(role("button", { name: /^Last\.fm/ }));
        yield* scene.type(label(t("settings.integrations.url")), "http://lidarr.lan:8686");
        yield* scene.type(label(t("settings.integrations.apiKey")), "typed-key");
        const lidarrSave = scene.root.querySelector('[data-form="lidarr"] button[type="submit"]');
        expect(lidarrSave).toBeInstanceOf(HTMLButtonElement);
        yield* scene.run(
          Effect.sync(() => {
            if (lidarrSave instanceof HTMLButtonElement) lidarrSave.click();
          }),
        );

        expect(update).toHaveBeenCalledWith({
          url: "http://lidarr.lan:8686",
          apiKey: "typed-key",
          rootFolder: "",
        });
        expect(toasts.shown.map((toast) => toast.message)).toContain(
          t("settings.integrations.saved"),
        );
        yield* scene.expect(text(t("settings.integrations.pinned"))).toBeVisible;
        yield* scene.expect(label(t("settings.integrations.sharedSecret"))).toBeAbsent;
      }),
    ).pipe(Effect.provide([TestClock.layer(), toasts.layer])),
  );
});

test("settings-integrations: updates search, ListenBrainz and lyrics settings", async () => {
  const toasts = recordingToasts();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockResolvedValue(connected);
        const updateSearch = vi.spyOn(api.integrations, "updateSearch").mockResolvedValue({
          ...connected,
          search: {
            providers: ["musicbrainz"],
            musicbrainzContact: "me@example.org",
            pinned: false,
          },
        });
        const updateListenbrainz = vi
          .spyOn(api.integrations, "updateListenbrainz")
          .mockResolvedValue({
            ...connected,
            listenbrainz: { ...connected.listenbrainz, recommendationsEnabled: false },
          });
        const updateLyrics = vi.spyOn(api.integrations, "updateLyrics").mockResolvedValue({
          ...connected,
          lyrics: { online: false, pinned: false },
        });
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.click(
          role("button", { name: new RegExp(`^${t("settings.integrations.searchTitle")}`) }),
        );
        yield* scene.click(role("switch", { name: t("settings.integrations.providerDeezer") }));
        yield* scene.type(label(t("settings.integrations.musicbrainzContact")), "me@example.org");
        const searchSave = scene.root.querySelector('[data-form="search"] button[type="submit"]');
        yield* scene.run(
          Effect.sync(() => {
            if (searchSave instanceof HTMLButtonElement) searchSave.click();
          }),
        );
        expect(updateSearch).toHaveBeenCalledWith({
          providers: ["musicbrainz"],
          musicbrainzContact: "me@example.org",
        });

        yield* scene.click(
          role("button", { name: new RegExp(`^${t("settings.integrations.listenbrainzTitle")}`) }),
        );
        yield* scene.click(
          role("switch", { name: t("settings.integrations.recommendationsOnline") }),
        );
        const lbSave = scene.root.querySelector('[data-form="listenbrainz"] button[type="submit"]');
        yield* scene.run(
          Effect.sync(() => {
            if (lbSave instanceof HTMLButtonElement) lbSave.click();
          }),
        );
        expect(updateListenbrainz).toHaveBeenCalledWith({
          apiUrl: "https://api.listenbrainz.org",
          labsUrl: "https://labs.api.listenbrainz.org",
          recommendationsEnabled: false,
        });

        yield* scene.click(role("button", { name: /^Paroles/ }));
        yield* scene.click(role("switch", { name: t("settings.integrations.lyricsOnline") }));
        const lyricsSave = scene.root.querySelector('[data-form="lyrics"] button[type="submit"]');
        yield* scene.run(
          Effect.sync(() => {
            if (lyricsSave instanceof HTMLButtonElement) lyricsSave.click();
          }),
        );
        expect(updateLyrics).toHaveBeenCalledWith({ online: false });
      }),
    ).pipe(Effect.provide([TestClock.layer(), toasts.layer])),
  );
});

test("settings-integrations: explains 401 with a sign-in action and shows details on 500", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockRejectedValue(
          new SonarApiError({
            status: 401,
            code: "unauthorized",
            detail: "Sign in",
            problem: null,
          }),
        );
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.expect(text(t("error.authRequired"))).toBeVisible;
        yield* scene.expect(role("link", { name: t("error.signIn") })).toBeVisible;
      }),
    ).pipe(Effect.provide([TestClock.layer(), recordingToasts().layer])),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockRejectedValue(
          new SonarApiError({
            status: 500,
            code: "internal_error",
            detail: "Database locked",
            problem: null,
          }),
        );
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.expect(
          text(t("error.httpDetail", { status: "500", detail: "Database locked" })),
        ).toBeVisible;
      }),
    ).pipe(Effect.provide([TestClock.layer(), recordingToasts().layer])),
  );
});

test("settings-integrations: shows a calm unavailable notice when the server returns 404", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockRejectedValue(
          new SonarApiError({ status: 404, code: "not_found", detail: "Not found", problem: null }),
        );
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.expect(text(t("settings.unavailableOnServer"))).toBeVisible;
        yield* scene.expect(role("alert")).toBeAbsent;
      }),
    ).pipe(Effect.provide([TestClock.layer(), recordingToasts().layer])),
  );
});

test("settings-integrations: typing keeps input focus with Lidarr profiles shown and preserves other cards' drafts on save", async () => {
  const toasts = recordingToasts();
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.integrations, "status").mockResolvedValue(connected);
        vi.spyOn(api.integrations, "updateLyrics").mockResolvedValue({
          ...connected,
          lyrics: { online: false, pinned: false },
        });
        const scene = yield* Scene.make(SettingsIntegrations(), { layers: [QueryClient.layer] });

        yield* scene.click(
          role("button", { name: new RegExp(`^${t("settings.integrations.searchTitle")}`) }),
        );
        yield* scene.click(role("button", { name: /^Paroles/ }));
        const contactInput = label(t("settings.integrations.musicbrainzContact"));
        yield* scene.type(contactInput, "abc");
        yield* scene.expect(contactInput).toBeFocused;
        yield* scene.expect(contactInput).toHaveValue("abc");

        yield* scene.click(role("switch", { name: t("settings.integrations.lyricsOnline") }));
        const lyricsSave = scene.root.querySelector('[data-form="lyrics"] button[type="submit"]');
        yield* scene.run(
          Effect.sync(() => {
            if (lyricsSave instanceof HTMLButtonElement) lyricsSave.click();
          }),
        );
        yield* scene.expect(contactInput).toHaveValue("abc");
      }),
    ).pipe(Effect.provide([TestClock.layer(), toasts.layer])),
  );
});
