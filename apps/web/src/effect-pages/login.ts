import { Command, Component, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Redacted, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { signIn, signUp } from "../lib/session.ts";
import { ApiFailure, AuthStatusQuery, apiFailure, loginLayer } from "./queries.ts";

const t = createTranslator("fr");

const setupRequired = (
  status: AsyncResult.AsyncResult<
    Schema.Schema.Type<typeof AuthStatusQuery.success> | null,
    unknown
  >,
): boolean =>
  AsyncResult.isSuccess(status) &&
  status.value !== null &&
  status.value.setupRequired &&
  !status.value.authenticated;

export const LoginPageMessage = UiSchema.TaggedEnum({
  UpdatedUsername: { username: Schema.String },
  UpdatedPassword: { password: Schema.Redacted(Schema.String) },
  SubmittedCredentials: {},
  SucceededSignIn: {},
  FailedSignIn: { message: Schema.String },
});

class SubmitCredentials extends Command.Service<SubmitCredentials>()(
  "sonar/web/SubmitCredentials",
  {
    args: {
      mode: Schema.Literals(["login", "setup"]),
      username: Schema.String,
      password: Schema.Redacted(Schema.String),
    },
    success: LoginPageMessage,
    invalidates: () => [AuthStatusQuery.entry({})],
    mode: "queue",
  },
) {
  static readonly layer = this.toLayer((credentials) =>
    Effect.tryPromise({
      try: () =>
        credentials.mode === "setup"
          ? signUp({
              username: credentials.username,
              password: Redacted.value(credentials.password),
            })
          : signIn({
              username: credentials.username,
              password: Redacted.value(credentials.password),
            }),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: () => LoginPageMessage.SucceededSignIn(),
        onFailure: (error) =>
          LoginPageMessage.FailedSignIn({
            message:
              error instanceof ApiFailure && error.detail.length > 0
                ? error.detail
                : credentials.mode === "setup"
                  ? "Création du compte impossible"
                  : t("auth.invalid"),
          }),
      }),
    ),
  );
}

const LoginPageDef = Html.component({
  name: "LoginPage",
  model: Schema.Struct({
    username: Schema.String,
    password: Schema.Redacted(Schema.String),
    error: Schema.String,
  }),
  message: LoginPageMessage,
  restore: false,
  queries: { status: { query: AuthStatusQuery, args: () => ({}) } },
});

const LoginPageNoDeps = LoginPageDef.make({
  init: () => ({ username: "", password: Redacted.make(""), error: "" }),
  update: {
    UpdatedUsername: ($, { username }) => $.evolve({ username }),
    UpdatedPassword: ($, { password }) => $.evolve({ password }),
    SubmittedCredentials: ($) =>
      $.model.username.trim().length === 0 || Redacted.value($.model.password).length === 0
        ? $.model
        : $.run(
            SubmitCredentials.make({
              mode: setupRequired($.queries.status) ? "setup" : "login",
              username: $.model.username.trim(),
              password: $.model.password,
            }),
          ),
    SucceededSignIn: ($) => $.run(Router.push(AppRoute, AppRoute.Home()).pipe(Command.asNoop)),
    FailedSignIn: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const setup = setupRequired(h.queries.status);
    return h.div
      .class("ui-card login-panel")
      .attrs({ "data-slot": "card" })
      .children(
        h.div
          .class("ui-card-header")
          .attrs({ "data-slot": "card-header" })
          .children(
            h.h1
              .class("ui-card-title")
              .attrs({ "data-slot": "card-title" })
              .children(setup ? "Créer le compte" : t("auth.signIn")),
            h.p
              .class("ui-card-description")
              .attrs({ "data-slot": "card-description" })
              .children(
                setup
                  ? "Premier démarrage : ce compte sera le propriétaire de l'instance."
                  : "sonar — musique auto-hébergée.",
              ),
          ),
        h.div
          .class("ui-card-content")
          .attrs({ "data-slot": "card-content" })
          .children(
            h.form
              .class("login-form")
              .on("submit", LoginPageMessage.SubmittedCredentials())
              .children(
                h.div.class("login-field").children(
                  h.label.attr("for", "login-username").children("Identifiant"),
                  h.input
                    .class("ui-input")
                    .attrs({
                      "data-slot": "input",
                      id: "login-username",
                      name: "username",
                      autocomplete: "username",
                      required: "",
                      autofocus: "",
                    })
                    .value(model.username)
                    .on("input", ({ value }) =>
                      LoginPageMessage.UpdatedUsername({ username: value }),
                    ),
                ),
                h.div.class("login-field").children(
                  h.label.attr("for", "login-password").children("Mot de passe"),
                  h.input
                    .class("ui-input")
                    .attrs({
                      "data-slot": "input",
                      id: "login-password",
                      name: "password",
                      type: "password",
                      autocomplete: setup ? "new-password" : "current-password",
                      required: "",
                    })
                    .value(Redacted.value(model.password))
                    .on("input", ({ value }) =>
                      LoginPageMessage.UpdatedPassword({ password: Redacted.make(value) }),
                    ),
                ),
                model.error.length > 0 &&
                  h.p.class("error").attr("role", "alert").children(model.error),
                h.button
                  .class("ui-button ui-button--default")
                  .attrs({ "data-slot": "button", "data-variant": "default", type: "submit" })
                  .disabled(h.isRunning(SubmitCredentials))
                  .children(t("auth.signIn")),
              ),
          ),
      );
  },
});

export const LoginPage = LoginPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(loginLayer, SubmitCredentials.layer)),
);
