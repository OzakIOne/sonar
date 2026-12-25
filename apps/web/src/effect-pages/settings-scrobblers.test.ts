// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { session } from "../lib/session.ts";
import { Toasts, type ToastOptions } from "../lib/toast.ts";
import { ScrobblerList } from "./schemas.ts";
import { SettingsScrobblers } from "./settings-scrobblers.ts";

const t = createTranslator("fr");

type Service = (typeof ScrobblerList.Type)["items"][number];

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

const librefm: Service = {
  pluginId: "scrobblers",
  scrobblerId: "librefm",
  name: "Libre.fm",
  description: "libre.fm",
  fields: ["username", "password"],
  selfHosted: false,
  address: null,
  available: true,
  connected: false,
  username: null,
  pendingScrobbles: 0,
};

const maloja: Service = {
  ...librefm,
  scrobblerId: "maloja",
  name: "Maloja",
  description: "github.com/krateng/maloja",
  fields: ["token"],
  selfHosted: true,
};

const connectedMaloja: Service = {
  ...maloja,
  address: "http://192.168.1.20:42010",
  connected: true,
  username: "ada",
  pendingScrobbles: 3,
};

const signInAs = (userRole: "owner" | "member") => {
  vi.spyOn(session, "changes", "get").mockReturnValue(
    Stream.make({
      user: {
        id: "u-1",
        username: "ada",
        displayName: "Ada",
        role: userRole,
        createdAt: "2026-01-01T00:00:00Z",
        lastSeenAt: null,
        scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
      },
      ready: true,
      version: 1,
    }),
  );
};

const makeScene = (toastsLayer: Layer.Layer<Toasts>) =>
  Scene.make(SettingsScrobblers(), { layers: [QueryClient.layer, toastsLayer] });

const connectButton = (name: string) =>
  role("button", { name: t("settings.scrobblers.connect", { name }) });
const submitButton = role("button", { name: t("settings.scrobblers.submit") });

test("settings-scrobblers: shows the connection state of each service", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        signInAs("owner");
        vi.spyOn(api.scrobbles, "services").mockResolvedValue({
          items: [
            librefm,
            connectedMaloja,
            { ...connectedMaloja, scrobblerId: "gone", name: "gone", available: false },
          ],
        });
        const scene = yield* makeScene(recordingToasts().layer);

        yield* scene.expect(connectButton("Libre.fm")).toBeVisible;
        yield* scene.expect(
          role("button", { name: t("settings.scrobblers.reconnect", { name: "Maloja" }) }),
        ).toBeVisible;
        yield* scene.expect(text(t("settings.scrobblers.unavailable"))).toBeVisible;
        yield* scene.expect(
          role("button", { name: t("settings.scrobblers.reconnect", { name: "gone" }) }),
        ).toBeAbsent;
        yield* scene.expect(
          role("button", { name: t("settings.scrobblers.disconnect", { name: "gone" }) }),
        ).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-scrobblers: says when no plugin adds a service", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        signInAs("owner");
        vi.spyOn(api.scrobbles, "services").mockResolvedValue({ items: [] });
        const scene = yield* makeScene(recordingToasts().layer);
        yield* scene.expect(text(t("settings.scrobblers.empty"))).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-scrobblers: connects with a password, hidden while typed", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        signInAs("member");
        vi.spyOn(api.scrobbles, "services").mockResolvedValue({ items: [librefm] });
        const connectSpy = vi
          .spyOn(api.scrobbles, "connectService")
          .mockResolvedValue({ ...librefm, connected: true, username: "ada" });
        const toasts = recordingToasts();
        const scene = yield* makeScene(toasts.layer);

        yield* scene.click(connectButton("Libre.fm"));
        const password = label(t("settings.scrobblers.password"));
        yield* scene.expect(password).toHaveAttribute("type", "password");
        yield* scene.expect(label(t("settings.scrobblers.address"))).toBeAbsent;
        yield* scene.type(label(t("settings.scrobblers.username")), " ada ");
        yield* scene.type(password, " p4ss ");
        yield* scene.click(submitButton);

        expect(connectSpy).toHaveBeenCalledWith({
          pluginId: "scrobblers",
          scrobblerId: "librefm",
          body: { username: "ada", password: " p4ss " },
        });
        yield* scene.expect(password).toBeAbsent;
        expect(toasts.shown).toEqual([
          {
            message: t("settings.scrobblers.connectDone", { name: "Libre.fm" }),
            tone: "success",
          },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-scrobblers: the owner gives the address and reads each error", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        signInAs("owner");
        vi.spyOn(api.scrobbles, "services").mockResolvedValue({ items: [maloja] });
        const connectSpy = vi.spyOn(api.scrobbles, "connectService");
        const scene = yield* makeScene(recordingToasts().layer);

        yield* scene.click(connectButton("Maloja"));
        yield* scene.type(label(t("settings.scrobblers.token")), "key");
        yield* scene.click(submitButton);
        yield* scene.expect(text(t("settings.scrobblers.error.addressRequired"))).toBeVisible;
        expect(connectSpy).not.toHaveBeenCalled();

        yield* scene.type(label(t("settings.scrobblers.address")), "http://192.168.1.20:42010");
        const failures: ReadonlyArray<{ readonly code: string; readonly key: MessageKey }> = [
          { code: "scrobbler_refused", key: "settings.scrobblers.error.refused" },
          { code: "scrobbler_unreachable", key: "settings.scrobblers.error.unreachable" },
          { code: "invalid_address", key: "settings.scrobblers.error.address" },
          { code: "invalid_body", key: "settings.scrobblers.error.invalid" },
          { code: "something_else", key: "settings.scrobblers.error.generic" },
        ];
        for (const { code, key } of failures) {
          connectSpy.mockRejectedValueOnce(
            new SonarApiError({ status: 422, code, detail: code, problem: {} }),
          );
          yield* scene.click(submitButton);
          yield* scene.expect(text(t(key))).toBeVisible;
          yield* scene
            .expect(label(t("settings.scrobblers.address")))
            .toHaveAttribute("aria-invalid", String(code === "invalid_address"));
        }
        expect(connectSpy).toHaveBeenLastCalledWith({
          pluginId: "scrobblers",
          scrobblerId: "maloja",
          body: { address: "http://192.168.1.20:42010", token: "key" },
        });
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-scrobblers: an open form takes the focus, hides disconnect and gives both back", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        signInAs("owner");
        vi.spyOn(api.scrobbles, "services").mockResolvedValue({ items: [connectedMaloja] });
        const scene = yield* makeScene(recordingToasts().layer);
        const reconnect = role("button", {
          name: t("settings.scrobblers.reconnect", { name: "Maloja" }),
        });
        const leave = role("button", {
          name: t("settings.scrobblers.disconnect", { name: "Maloja" }),
        });

        yield* scene.click(reconnect);
        yield* scene.expect(label(t("settings.scrobblers.address"))).toBeFocused;
        yield* scene.expect(leave).toBeAbsent;
        yield* scene.click(role("button", { name: t("settings.scrobblers.cancel") }));
        yield* scene.expect(leave).toBeVisible;
        yield* scene.expect(reconnect).toBeFocused;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-scrobblers: closes the form when the service is gone", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        signInAs("owner");
        const listSpy = vi
          .spyOn(api.scrobbles, "services")
          .mockResolvedValueOnce({ items: [librefm] })
          .mockResolvedValue({ items: [] });
        vi.spyOn(api.scrobbles, "connectService").mockRejectedValue(
          new SonarApiError({ status: 404, code: "not_found", detail: "gone", problem: {} }),
        );
        const toasts = recordingToasts();
        const scene = yield* makeScene(toasts.layer);

        yield* scene.click(connectButton("Libre.fm"));
        yield* scene.type(label(t("settings.scrobblers.username")), "ada");
        yield* scene.type(label(t("settings.scrobblers.password")), "p4ss");
        yield* scene.click(submitButton);
        yield* scene.expect(submitButton).toBeAbsent;
        yield* scene.expect(text(t("settings.scrobblers.empty"))).toBeVisible;
        expect(listSpy).toHaveBeenCalledTimes(2);
        expect(toasts.shown).toEqual([
          { message: t("settings.scrobblers.unavailable"), tone: "danger" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-scrobblers: a member waits for the owner to set the address", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        signInAs("member");
        vi.spyOn(api.scrobbles, "services").mockResolvedValue({ items: [maloja] });
        const scene = yield* makeScene(recordingToasts().layer);
        yield* scene.expect(text(t("settings.scrobblers.needsOwner"))).toBeVisible;
        yield* scene.expect(connectButton("Maloja")).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-scrobblers: disconnecting asks first", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        signInAs("owner");
        vi.spyOn(api.scrobbles, "services").mockResolvedValue({ items: [connectedMaloja] });
        const disconnectSpy = vi
          .spyOn(api.scrobbles, "disconnectService")
          .mockResolvedValue(undefined);
        const toasts = recordingToasts();
        const scene = yield* makeScene(toasts.layer);

        yield* scene.expect(text(t("settings.scrobblers.connectedAs", { name: "ada" })))
          .toBeVisible;
        yield* scene.expect(text(t("settings.scrobblers.pending", { count: "3" }))).toBeVisible;
        yield* scene.click(
          role("button", { name: t("settings.scrobblers.disconnect", { name: "Maloja" }) }),
        );
        expect(disconnectSpy).not.toHaveBeenCalled();
        yield* scene.expect(text(t("settings.scrobblers.disconnectDescription"))).toBeVisible;
        yield* scene.click(role("button", { name: t("settings.scrobblers.disconnectConfirm") }));
        expect(disconnectSpy).toHaveBeenCalledWith({
          pluginId: "scrobblers",
          scrobblerId: "maloja",
        });
        expect(toasts.shown).toEqual([
          { message: t("settings.scrobblers.disconnectDone"), tone: "success" },
        ]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("settings-scrobblers: shows last delivery error and explains 401 with sign-in link", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        signInAs("owner");
        vi.spyOn(api.scrobbles, "services").mockResolvedValue({
          items: [{ ...connectedMaloja, lastError: "HTTP 502 Bad Gateway" }],
        });
        const scene = yield* makeScene(recordingToasts().layer);
        yield* scene.expect(
          text(t("settings.scrobblers.lastError", { detail: "HTTP 502 Bad Gateway" })),
        ).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.scrobbles, "services").mockRejectedValue(
          new SonarApiError({
            status: 401,
            code: "unauthorized",
            detail: "Session required",
            problem: null,
          }),
        );
        const scene = yield* makeScene(recordingToasts().layer);
        yield* scene.expect(text(t("error.authRequired"))).toBeVisible;
        yield* scene.expect(role("link", { name: t("error.signIn") })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
