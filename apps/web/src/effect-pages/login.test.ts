// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Route, Router, RouterView } from "sigil/router";
import { Scene, label, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { homeRoute, loginRoute, rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import * as sessionLib from "../lib/session.ts";
import { LoginPage } from "./login.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const signedOut = { setupRequired: false, authenticated: false, user: null };
const needsSetup = { setupRequired: true, authenticated: false, user: null };

const makeLoginScene = () =>
  Scene.make(RouterView(), {
    url: "/login",
    layers: [
      QueryClient.layer,
      Router.layer({
        root: rootRoute,
        pages: [
          Route.page(homeRoute, () => h.div("Accueil")),
          Route.page(loginRoute, () => LoginPage()),
        ],
      }),
    ],
  });

test("login: empty submit shows field errors under their inputs", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.auth, "status").mockResolvedValue(signedOut);
        const signInSpy = vi.spyOn(sessionLib, "signIn");

        const scene = yield* makeLoginScene();

        yield* scene.click(role("button", { name: "Se connecter" }));
        expect(signInSpy).not.toHaveBeenCalled();
        yield* scene.expect(text("Saisis ton identifiant.")).toBeVisible;
        yield* scene.expect(text("Saisis ton mot de passe.")).toBeVisible;
        yield* scene.expect(label("Identifiant")).toHaveAttribute("aria-invalid", "true");
        yield* scene.expect(label("Mot de passe")).toHaveAttribute("aria-invalid", "true");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("login: whitespace-only username is rejected before reaching the server", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.auth, "status").mockResolvedValue(signedOut);
        const signInSpy = vi.spyOn(sessionLib, "signIn");

        const scene = yield* makeLoginScene();

        yield* scene.type(label("Identifiant"), "   ");
        yield* scene.type(label("Mot de passe"), "correct horse");
        yield* scene.click(role("button", { name: "Se connecter" }));

        expect(signInSpy).not.toHaveBeenCalled();
        yield* scene.expect(text("Saisis ton identifiant.")).toBeVisible;
        yield* scene.expect(label("Identifiant")).toHaveAttribute("aria-invalid", "true");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("login: valid submit trims username, announces server error, and clears error on edit", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.auth, "status").mockResolvedValue(signedOut);
        const signInSpy = vi
          .spyOn(sessionLib, "signIn")
          .mockRejectedValueOnce(
            new SonarApiError({
              status: 401,
              code: "invalid_credentials",
              detail: "bad",
              problem: {},
            }),
          )
          .mockResolvedValueOnce(undefined);

        const scene = yield* makeLoginScene();

        yield* scene.type(label("Identifiant"), " owner ");
        yield* scene.type(label("Mot de passe"), "correct horse");
        yield* scene.click(role("button", { name: "Se connecter" }));

        expect(signInSpy).toHaveBeenCalledWith({
          username: "owner",
          password: "correct horse",
        });
        yield* scene.expect(role("alert")).toHaveText("Identifiants refusés.");
        yield* scene
          .expect(label("Mot de passe"))
          .toHaveAttribute("aria-describedby", "login-status-error");

        yield* scene.type(label("Mot de passe"), "new pass");
        yield* scene.expect(role("alert")).toBeAbsent;

        yield* scene.click(role("button", { name: "Se connecter" }));
        yield* scene.expectUrl("/");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("login: setup mode creates the owner account", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        vi.spyOn(api.auth, "status").mockResolvedValue(needsSetup);
        const signUpSpy = vi.spyOn(sessionLib, "signUp").mockResolvedValue(undefined);

        const scene = yield* makeLoginScene();

        yield* scene.type(label("Identifiant"), "owner");
        yield* scene.type(label("Mot de passe"), "correct horse");
        yield* scene.click(role("button", { name: "Créer le compte" }));

        expect(signUpSpy).toHaveBeenCalledWith({
          username: "owner",
          password: "correct horse",
        });
        yield* scene.expectUrl("/");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
