// @vitest-environment happy-dom
import { createTranslator } from "@sonar/i18n";
import { Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Route, Router, RouterView } from "sigil/router";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { loginRoute, rootRoute, settingsRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { session } from "../lib/session.ts";
import { Toasts } from "../lib/toast.ts";
import { SettingsServerKey } from "./settings-server-key.ts";
import { SettingsSecurityLog } from "./settings-security-log.ts";
import { SettingsApiTokens } from "./settings-api-tokens.ts";
import { SettingsPage } from "./settings-page.ts";

const t = createTranslator("fr");

afterEach(() => {
  vi.restoreAllMocks();
});

const mountKey = Effect.suspend(() =>
  Scene.make(SettingsServerKey(), { layers: [QueryClient.layer, Toasts.layer] }),
);

const stubPageApis = () => {
  vi.spyOn(api.scrobbles, "settings").mockResolvedValue({
    enabled: false,
    lastfmConnected: false,
    listenbrainzConnected: false,
    pendingScrobbles: 0,
  });
  vi.spyOn(api.scrobbles, "services").mockResolvedValue({ items: [] });
  vi.spyOn(api.system, "version").mockResolvedValue({
    version: "1.0.0",
    commit: "",
    builtAt: "",
    contract: "v1",
  });
  vi.spyOn(api.subsonic, "settings").mockResolvedValue({
    configured: false,
    username: "owner",
    restPath: "/rest",
    createdAt: null,
  });
  vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [] });
  vi.spyOn(api.security, "events").mockResolvedValue({
    items: [],
    total: 0,
    limit: 20,
    offset: 0,
  });
  vi.spyOn(api.security, "alerts").mockResolvedValue({ events: [], expiringTokens: [] });
  vi.spyOn(api.users, "list").mockResolvedValue({ items: [], total: 0, limit: 200, offset: 0 });
  vi.spyOn(api.library, "paths").mockResolvedValue({
    libraryDir: "/music",
    inboxDir: "/inbox",
    folders: [],
    pinned: { inboxDir: false, libraryDir: false, folders: false },
  });
};

test("is hidden when the server key is not configured", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.security, "serverKey").mockResolvedValue({
          configured: false,
          access: "off",
          maxAccess: "off",
        });
        const scene = yield* mountKey;
        yield* scene.expect(role("heading", { name: t("settings.serverKey.title") })).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("limits choices to maxAccess and confirms going off or lower", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [] });
        vi.spyOn(api.security, "events").mockResolvedValue({
          items: [],
          total: 0,
          limit: 20,
          offset: 0,
        });
        const serverKey = vi
          .spyOn(api.security, "serverKey")
          .mockResolvedValueOnce({ configured: true, access: "write", maxAccess: "write" })
          .mockResolvedValue({ configured: true, access: "read", maxAccess: "write" });
        const setServerKey = vi.spyOn(api.security, "setServerKey").mockResolvedValue({
          configured: true,
          access: "read",
          maxAccess: "write",
        });

        const scene = yield* mountKey;
        yield* scene.expect(
          text(
            t("settings.serverKey.current", {
              access: t("settings.serverKey.access.write"),
            }),
          ),
        ).toBeVisible;
        const select = label(t("settings.serverKey.choice"));
        const options = [...scene.root.querySelectorAll("select option")].map(
          (option) => option.getAttribute("value") ?? "",
        );
        expect(options).toEqual(["off", "read", "write"]);
        yield* scene.expect(select).toHaveValue("write");

        yield* scene.select(select, "read");
        yield* scene.click(role("button", { name: t("settings.serverKey.change") }));
        expect(setServerKey).not.toHaveBeenCalled();
        yield* scene.expect(text(t("settings.serverKey.confirmTitle"))).toBeVisible;
        yield* scene.expect(
          text(
            t("settings.serverKey.confirmDescription", {
              access: t("settings.serverKey.access.read"),
            }),
          ),
        ).toBeVisible;
        yield* scene.click(role("button", { name: t("settings.serverKey.confirmChange") }));
        expect(setServerKey).toHaveBeenCalledWith({ access: "read" });
        yield* scene.expect(
          text(
            t("settings.serverKey.current", {
              access: t("settings.serverKey.access.read"),
            }),
          ),
        ).toBeVisible;
        expect(serverKey).toHaveBeenCalledTimes(2);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("raises access without confirmation", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.security, "serverKey").mockResolvedValue({
          configured: true,
          access: "read",
          maxAccess: "full",
        });
        const setServerKey = vi.spyOn(api.security, "setServerKey").mockResolvedValue({
          configured: true,
          access: "write",
          maxAccess: "full",
        });
        const scene = yield* mountKey;
        yield* scene.select(label(t("settings.serverKey.choice")), "write");
        yield* scene.click(role("button", { name: t("settings.serverKey.change") }));
        expect(setServerKey).toHaveBeenCalledWith({ access: "write" });
        yield* scene.expect(text(t("settings.serverKey.confirmTitle"))).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("refreshes tokens and the security log after a server key change", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const list = vi.spyOn(api.apiTokens, "list").mockResolvedValue({ items: [] });
        const events = vi.spyOn(api.security, "events").mockResolvedValue({
          items: [],
          total: 0,
          limit: 20,
          offset: 0,
        });
        vi.spyOn(api.security, "serverKey")
          .mockResolvedValueOnce({ configured: true, access: "write", maxAccess: "full" })
          .mockResolvedValue({ configured: true, access: "read", maxAccess: "full" });
        vi.spyOn(api.security, "setServerKey").mockResolvedValue({
          configured: true,
          access: "read",
          maxAccess: "full",
        });

        const scene = yield* Scene.make(
          h.div(SettingsApiTokens(), SettingsSecurityLog(), SettingsServerKey()),
          { layers: [QueryClient.layer, Toasts.layer] },
        );
        yield* scene.select(label(t("settings.serverKey.choice")), "read");
        yield* scene.click(role("button", { name: t("settings.serverKey.change") }));
        yield* scene.click(role("button", { name: t("settings.serverKey.confirmChange") }));
        yield* scene.expect(
          text(
            t("settings.serverKey.current", {
              access: t("settings.serverKey.access.read"),
            }),
          ),
        ).toBeVisible;
        expect(list).toHaveBeenCalledTimes(2);
        expect(events).toHaveBeenCalledTimes(2);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("is hidden for a member", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        stubPageApis();
        const serverKey = vi.spyOn(api.security, "serverKey");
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
        const scene = yield* Scene.make(RouterView(), {
          url: "/settings",
          layers: [
            QueryClient.layer,
            Toasts.layer,
            Router.layer({
              root: rootRoute,
              pages: [
                Route.page(loginRoute, () => h.div("Login")),
                Route.page(settingsRoute, () => SettingsPage()),
              ],
            }),
          ],
        });
        yield* scene.expect(role("heading", { name: t("settings.serverKey.title") })).toBeAbsent;
        expect(serverKey).not.toHaveBeenCalled();
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
