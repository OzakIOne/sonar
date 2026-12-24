// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator, type MessageKey } from "@sonar/i18n";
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
import { Federation } from "./schemas.ts";
import { SettingsPage } from "./settings-page.ts";
import { SettingsFederation } from "./settings-federation.ts";

const t = createTranslator("fr");

afterEach(() => {
  vi.useRealTimers();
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

type FederationState = typeof Federation.Type;

type Peer = FederationState["peers"][number];
type Grant = FederationState["grants"][number];

const peer: Peer = {
  id: "peer-1",
  name: "PC",
  url: "http://192.168.1.20:7340",
  status: "online",
  tracks: 42,
  duplicates: 2,
  lastSeenAt: "2026-12-24T10:30:00.000Z",
};

const grant: Grant = {
  id: "grant-1",
  name: "MacBook",
  createdAt: "2026-12-20T09:00:00.000Z",
  lastUsedAt: null,
};

const state = (overrides?: Partial<FederationState>): FederationState => ({
  serverId: "server-1",
  grants: [],
  peers: [],
  ...overrides,
});

const makeScene = (toastsLayer: Layer.Layer<Toasts>) =>
  Scene.make(SettingsFederation(), {
    layers: [QueryClient.layer, toastsLayer],
  });

test("settings-federation: lists peers and grants with status, counts and dates", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.federation, "get").mockResolvedValue(
          state({ peers: [peer], grants: [grant] }),
        );
        const toasts = recordingToasts();

        const scene = yield* makeScene(toasts.layer);

        yield* scene.expect(role("heading", { name: t("settings.federation.title") })).toBeVisible;
        yield* scene.expect(text(peer.name)).toBeVisible;
        yield* scene.expect(text(peer.url)).toBeVisible;
        yield* scene.expect(text(t("settings.federation.statusOnline"))).toBeVisible;
        yield* scene.expect(text(t("settings.federation.tracksMany", { count: "42" }))).toBeVisible;
        yield* scene.expect(text(t("settings.federation.duplicatesMany", { count: "2" })))
          .toBeVisible;
        yield* scene.expect(text(grant.name)).toBeVisible;
        yield* scene.expect(text(t("settings.federation.lastUsedNever"))).toBeVisible;
        yield* scene.expect(role("button", { name: t("settings.federation.check") })).toBeVisible;
        yield* scene.expect(role("button", { name: t("settings.federation.remove") })).toBeVisible;
        yield* scene.expect(role("button", { name: t("settings.federation.revoke") })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-federation: section is hidden from a non-owner", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.scrobbles, "settings").mockResolvedValue({
          enabled: false,
          lastfmConnected: false,
          listenbrainzConnected: false,
          pendingScrobbles: 0,
        });
        vi.spyOn(api.system, "version").mockResolvedValue({
          version: "1.0.0",
          commit: "",
          builtAt: "",
          contract: "v1",
        });
        vi.spyOn(api.subsonic, "settings").mockResolvedValue({
          configured: false,
          username: "member",
          restPath: "/rest",
          createdAt: null,
        });
        vi.spyOn(api.users, "list").mockResolvedValue({
          items: [],
          total: 0,
          limit: 200,
          offset: 0,
        });
        const getSpy = vi.spyOn(api.federation, "get").mockResolvedValue(state());
        vi.spyOn(session, "changes", "get").mockReturnValue(
          Stream.make({
            user: {
              id: "u-1",
              username: "member",
              displayName: "Member",
              role: "member",
              createdAt: "2026-01-01T00:00:00Z",
              lastSeenAt: null,
              scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
            },
            ready: true,
            version: 1,
          }),
        );
        const toasts = recordingToasts();

        const scene = yield* Scene.make(RouterView(), {
          url: "/settings",
          layers: [
            QueryClient.layer,
            toasts.layer,
            Router.layer({
              root: rootRoute,
              pages: [
                Route.page(loginRoute, () => h.div("Login")),
                Route.page(settingsRoute, () => SettingsPage()),
              ],
            }),
          ],
        });

        yield* scene.expect(role("heading", { name: t("settings.title") })).toBeVisible;
        yield* scene.expect(role("heading", { name: t("settings.federation.title") })).toBeAbsent;
        expect(getSpy).not.toHaveBeenCalled();
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-federation: adds a server, clears the token and reports each error code", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.federation, "get").mockResolvedValue(state());
        const addSpy = vi.spyOn(api.federation, "addPeer").mockResolvedValue({
          ...peer,
          status: "pending",
          tracks: 0,
          duplicates: 0,
          lastSeenAt: null,
        });
        const toasts = recordingToasts();

        const scene = yield* makeScene(toasts.layer);
        const nameField = label(t("settings.federation.peerName"));
        const urlField = label(t("settings.federation.peerUrl"));
        const tokenField = label(t("settings.federation.peerToken"));

        yield* scene.expect(tokenField).toHaveAttribute("type", "password");
        yield* scene.expect(tokenField).toHaveAttribute("autocomplete", "off");

        yield* scene.type(nameField, " PC ");
        yield* scene.type(urlField, " http://192.168.1.20:7340 ");
        yield* scene.type(tokenField, "secret-token");
        yield* scene.click(role("button", { name: t("settings.federation.addPeer") }));

        expect(addSpy).toHaveBeenCalledWith({
          name: "PC",
          url: "http://192.168.1.20:7340",
          token: "secret-token",
        });
        yield* scene.expect(tokenField).toHaveValue("");
        yield* scene.expect(nameField).toHaveValue("");
        expect(toasts.shown).toEqual([
          { message: t("settings.federation.peerAdded"), tone: "success" },
        ]);

        const errors: ReadonlyArray<{ readonly code: string; readonly key: MessageKey }> = [
          { code: "invalid_peer_url", key: "settings.federation.error.invalidPeerUrl" },
          { code: "peer_unreachable", key: "settings.federation.error.peerUnreachable" },
          { code: "peer_unauthorized", key: "settings.federation.error.peerUnauthorized" },
          { code: "peer_is_self", key: "settings.federation.error.peerIsSelf" },
          { code: "peer_exists", key: "settings.federation.error.peerExists" },
          { code: "something_else", key: "settings.federation.error.generic" },
        ];

        for (const failure of errors) {
          addSpy.mockRejectedValueOnce(
            new SonarApiError({
              status: 422,
              code: failure.code,
              detail: failure.code,
              problem: {},
            }),
          );
          yield* scene.type(nameField, "PC");
          yield* scene.type(urlField, "http://192.168.1.20:7340");
          yield* scene.type(tokenField, "bad-token");
          yield* scene.click(role("button", { name: t("settings.federation.addPeer") }));
          yield* scene.expect(text(t(failure.key))).toBeVisible;
        }
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-federation: creates a grant, shows the token once, copies it and closes it", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.federation, "get").mockResolvedValue(state());
        const createSpy = vi.spyOn(api.federation, "createGrant").mockResolvedValue({
          grant,
          token: "one-time-token",
        });
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", {
          value: { writeText },
          configurable: true,
        });
        const toasts = recordingToasts();

        const scene = yield* makeScene(toasts.layer);
        const nameField = label(t("settings.federation.grantName"));

        yield* scene.type(nameField, " MacBook ");
        yield* scene.click(role("button", { name: t("settings.federation.createGrant") }));

        expect(createSpy).toHaveBeenCalledWith({ name: "MacBook" });
        yield* scene.expect(text("one-time-token")).toBeVisible;
        yield* scene.expect(text(t("settings.federation.tokenOnce"))).toBeVisible;
        yield* scene.expect(nameField).toHaveValue("");

        yield* scene.click(role("button", { name: t("settings.federation.copy") }));
        expect(writeText).toHaveBeenCalledWith("one-time-token");

        yield* scene.click(role("button", { name: t("settings.federation.close") }));
        yield* scene.expect(text("one-time-token")).toBeAbsent;
        yield* scene.expect(text(t("settings.federation.tokenOnce"))).toBeAbsent;
        expect(toasts.shown).toEqual([
          { message: t("settings.federation.grantCreated"), tone: "success" },
          { message: t("settings.federation.copied"), tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-federation: removing a server and revoking access ask for confirmation", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.federation, "get").mockResolvedValue(
          state({ peers: [peer], grants: [grant] }),
        );
        const removeSpy = vi.spyOn(api.federation, "removePeer").mockResolvedValue(undefined);
        const revokeSpy = vi.spyOn(api.federation, "revokeGrant").mockResolvedValue(undefined);
        const toasts = recordingToasts();

        const scene = yield* makeScene(toasts.layer);

        yield* scene.click(role("button", { name: t("settings.federation.remove") }));
        expect(removeSpy).not.toHaveBeenCalled();
        yield* scene.expect(text(t("settings.federation.removeTitle", { name: peer.name })))
          .toBeVisible;
        yield* scene.expect(text(t("settings.federation.removeDescription"))).toBeVisible;
        yield* scene.click(role("button", { name: t("settings.federation.confirmRemove") }));
        expect(removeSpy).toHaveBeenCalledWith(peer.id);

        yield* scene.click(role("button", { name: t("settings.federation.revoke") }));
        expect(revokeSpy).not.toHaveBeenCalled();
        yield* scene.expect(text(t("settings.federation.revokeTitle", { name: grant.name })))
          .toBeVisible;
        yield* scene.expect(text(t("settings.federation.revokeDescription"))).toBeVisible;
        yield* scene.click(role("button", { name: t("settings.federation.confirmRevoke") }));
        expect(revokeSpy).toHaveBeenCalledWith(grant.id);

        expect(toasts.shown).toEqual([
          { message: t("settings.federation.removed"), tone: "success" },
          { message: t("settings.federation.grantRevoked"), tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-federation: pending peers refresh until none is pending", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const getSpy = vi
          .spyOn(api.federation, "get")
          .mockResolvedValueOnce(state({ peers: [{ ...peer, status: "pending" }] }))
          .mockResolvedValue(state({ peers: [peer] }));
        const toasts = recordingToasts();

        const scene = yield* makeScene(toasts.layer);

        yield* scene.expect(text(t("settings.federation.statusPending"))).toBeVisible;
        expect(getSpy).toHaveBeenCalledTimes(1);

        vi.advanceTimersByTime(2_000);
        yield* scene.settle;
        yield* scene.expect(text(t("settings.federation.statusOnline"))).toBeVisible;
        expect(getSpy).toHaveBeenCalledTimes(2);

        vi.advanceTimersByTime(10_000);
        yield* scene.settle;
        expect(getSpy).toHaveBeenCalledTimes(2);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
