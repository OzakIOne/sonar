import { Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import type { Scope } from "effect";
import { Effect, Redacted } from "effect";
import { expect, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import { LoginPage, LoginPageMessage, LoginValidation, SubmitCredentials } from "./login.ts";

const withRouter = (effect: Effect.Effect<void, never, Router.Router | Scope.Scope>) =>
  Effect.scoped(
    effect.pipe(Effect.provide(Router.memory({ routes: AppRoute, url: "http://localhost/login" }))),
  );

const password = Redacted.make("correct horse");

const signedOut = { setupRequired: false, authenticated: false, user: null };
const needsSetup = { setupRequired: true, authenticated: false, user: null };

test("login: a field shows its error once it is left, not before", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(LoginPage, {});
        s.loaded("status", signedOut);
        expect(LoginValidation.validate(s.model.form).fields.username._tag).toBe("NotValidated");

        expect(s.model.form.touched).toEqual([]);

        s.send(LoginPageMessage.BlurredField({ field: "username" }));
        expect(s.model.form.touched).toEqual(["username"]);
        expect(LoginValidation.validate(s.model.form).fields.username).toMatchObject({
          _tag: "Invalid",
          errors: ["Saisis ton identifiant."],
        });

        s.send(LoginPageMessage.UpdatedUsername({ username: "owner" }));
        expect(LoginValidation.validate(s.model.form).fields.username._tag).toBe("Valid");
        expect(LoginValidation.validate(s.model.form).fields.password._tag).toBe("NotValidated");
      }),
    ),
  );
});

test("login: an empty submit shows both errors and sends nothing", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(LoginPage, {});
        s.loaded("status", signedOut);
        s.send(LoginPageMessage.SubmittedCredentials()).expectNone();
        expect(LoginValidation.validate(s.model.form).fields).toMatchObject({
          username: { _tag: "Invalid" },
          password: { _tag: "Invalid" },
        });
      }),
    ),
  );
});

test("login: a valid submit signs in with the trimmed username", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(LoginPage, {});
        s.loaded("status", signedOut);
        s.send(LoginPageMessage.UpdatedUsername({ username: " owner " }))
          .send(LoginPageMessage.UpdatedPassword({ password }))
          .send(LoginPageMessage.SubmittedCredentials())
          .expectExact(SubmitCredentials.make({ mode: "login", username: "owner", password }))
          .resolve(
            SubmitCredentials,
            LoginPageMessage.FailedSignIn({ message: "Identifiants invalides." }),
          );
      }),
    ),
  );
});

test("login: setup mode creates the owner account", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(LoginPage, {});
        s.loaded("status", needsSetup);
        s.send(LoginPageMessage.UpdatedUsername({ username: "owner" }))
          .send(LoginPageMessage.UpdatedPassword({ password }))
          .send(LoginPageMessage.SubmittedCredentials())
          .expectExact(SubmitCredentials.make({ mode: "setup", username: "owner", password }))
          .resolve(
            SubmitCredentials,
            LoginPageMessage.FailedSignIn({ message: "Création du compte impossible" }),
          );
      }),
    ),
  );
});

test("login: the server's error shows until the next edit", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(LoginPage, {});
        s.loaded("status", signedOut);
        s.send(LoginPageMessage.FailedSignIn({ message: "Identifiants invalides." }));
        expect(s.model.error).toBe("Identifiants invalides.");
        s.send(LoginPageMessage.UpdatedPassword({ password }));
        expect(s.model.error).toBe("");
      }),
    ),
  );
});

test("scene: an empty submit shows the field errors under their inputs", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LoginPage, {});
        s.loaded("status", signedOut)
          .click(HtmlLocator.role("button", { name: "Se connecter" }))
          .expect(Locator.text("Saisis ton identifiant."))
          .toHaveText("Saisis ton identifiant.")
          .expect(Locator.text("Saisis ton mot de passe."))
          .toHaveText("Saisis ton mot de passe.")
          .expect(HtmlLocator.label("Identifiant"))
          .toHaveAttribute("aria-invalid", "true")
          .expect(HtmlLocator.label("Mot de passe"))
          .toHaveAttribute("aria-invalid", "true");
      }),
    ),
  );
});

test("scene: the labels drive the sign-in, and a server error is announced", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(LoginPage, {});
        s.loaded("status", signedOut)
          .type(HtmlLocator.label("Identifiant"), "owner")
          .type(HtmlLocator.label("Mot de passe"), "correct horse")
          .click(HtmlLocator.role("button", { name: "Se connecter" }))
          .expectExact(SubmitCredentials.make({ mode: "login", username: "owner", password }))
          .resolve(
            SubmitCredentials,
            LoginPageMessage.FailedSignIn({ message: "Mot de passe invalide." }),
          )
          .expect(Locator.attr("id", "login-status-error"))
          .toHaveText("Mot de passe invalide.")
          .expect(HtmlLocator.label("Mot de passe"))
          .toHaveAttribute("aria-describedby", "login-status-error");
      }),
    ),
  );
});
