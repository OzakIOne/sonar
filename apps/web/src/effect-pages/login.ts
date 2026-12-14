import { Command, Component, Router, UiSchema, Validation } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { signIn, signUp } from "../lib/session.ts";
import { ApiFailure, AuthStatusQuery, apiFailure, loginLayer } from "./queries.ts";
import { ServerSwitcher } from "./server-switcher.ts";

const t = createTranslator("fr");

const setupRequired = (
  status: AsyncResult.AsyncResult<
    Schema.Schema.Type<typeof AuthStatusQuery.success> | null,
    ApiFailure
  >,
): boolean =>
  AsyncResult.isSuccess(status) &&
  status.value !== null &&
  status.value.setupRequired &&
  !status.value.authenticated;

export const LoginValidation = Validation.make(
  {
    username: {
      required: t("auth.username.required"),
      rules: [Validation.Rule.maxLength(64, t("auth.username.tooLong"))],
    },
    password: {
      value: Schema.Redacted(Schema.String),
      required: t("auth.password.required"),
      rules: [[(password) => Redacted.value(password).length <= 256, t("auth.password.tooLong")]],
    },
  },
  { mode: "onBlur" },
);

export const LoginPageMessage = UiSchema.TaggedEnum({
  UpdatedUsername: { username: Schema.String },
  UpdatedPassword: { password: Schema.Redacted(Schema.String) },
  BlurredField: { field: Schema.Literals(["username", "password"]) },
  SubmittedCredentials: {},
  SucceededSignIn: {},
  FailedSignIn: { message: Schema.String },
});

const failureMessage = (error: ApiFailure, mode: "login" | "setup"): string => {
  if (error.status === 429) return t("auth.tooManyAttempts");
  if (error.status === 0) return t("error.network");
  return mode === "setup" ? t("auth.setup.failed") : t("auth.invalid");
};

export class SubmitCredentials extends Command.Service<SubmitCredentials>()(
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
            message: failureMessage(error, credentials.mode),
          }),
      }),
    ),
  );
}

const LoginPageDef = Html.component({
  name: "LoginPage",
  model: Schema.Struct({
    form: LoginValidation.State,
    error: Schema.String,
  }),
  message: LoginPageMessage,
  restore: false,
  queries: { status: { query: AuthStatusQuery, args: () => ({}) } },
});

const fieldIds = {
  username: { input: "login-username", error: "login-username-error" },
  password: { input: "login-password", error: "login-password-error" },
} as const;

const errorList = <Msg>({
  h,
  id,
  errors,
}: {
  readonly h: Html.H<Msg>;
  readonly id: string;
  readonly errors: ReadonlyArray<string>;
}) =>
  h.ul
    .class("field-error")
    .attr("id", id)
    .children(errors.map((message, index) => h.li.key(String(index)).children(message)));

const LoginPageNoDeps = LoginPageDef.make({
  init: () => ({
    form: LoginValidation.init({ username: "", password: Redacted.make("") }),
    error: "",
  }),
  update: {
    UpdatedUsername: ($, { username }) => ({
      ...$.model,
      form: LoginValidation.change($.model.form, "username", username),
      error: "",
    }),
    UpdatedPassword: ($, { password }) => ({
      ...$.model,
      form: LoginValidation.change($.model.form, "password", password),
      error: "",
    }),
    BlurredField: ($, { field }) => ({
      ...$.model,
      form: LoginValidation.blur($.model.form, field),
    }),
    SubmittedCredentials: ($) => {
      const form = LoginValidation.submit($.model.form);
      return Option.match(LoginValidation.validate(form).value, {
        onNone: () => ({ ...$.model, form, error: "" }),
        onSome: ({ username, password }) =>
          $.evolve({ form, error: "" }).run(
            SubmitCredentials.make({
              mode: setupRequired($.queries.status) ? "setup" : "login",
              username: username.trim(),
              password,
            }),
          ),
      });
    },
    SucceededSignIn: ($) => $.run(Router.push(AppRoute, AppRoute.Home()).pipe(Command.asNoop)),
    FailedSignIn: ($, { message }) => $.evolve({ error: message }),
  },
  view: (h, model) => {
    const setup = setupRequired(h.queries.status);
    const { fields } = LoginValidation.validate(model.form);
    const serverErrorShown = model.error.length > 0;
    const usernameErrors = fields.username._tag === "Invalid" ? fields.username.errors : [];
    const passwordErrors = fields.password._tag === "Invalid" ? fields.password.errors : [];
    const described =
      passwordErrors.length > 0
        ? fieldIds.password.error
        : serverErrorShown
          ? "login-status-error"
          : undefined;

    return h.div.class("login-shell").children(
      h.div
        .class("ui-card login-panel")
        .attrs({ "data-slot": "card" })
        .children(
          h.div
            .class("ui-card-header")
            .attrs({ "data-slot": "card-header" })
            .children(
              h.span.class("login-brand").children("sonar"),
              h.h1
                .class("ui-card-title")
                .attrs({ "data-slot": "card-title" })
                .children(setup ? t("auth.setup.title") : t("auth.signIn")),
              h.p
                .class("ui-card-description")
                .attrs({ "data-slot": "card-description" })
                .children(setup ? t("auth.setup.description") : t("auth.tagline")),
            ),
          h.div
            .class("ui-card-content")
            .attrs({ "data-slot": "card-content" })
            .children(
              h.form
                .class("login-form")
                .attr("novalidate", "")
                .on("submit", LoginPageMessage.SubmittedCredentials())
                .children(
                  h.div.class("login-field").children(
                    h.label.attr("for", fieldIds.username.input).children(t("auth.username")),
                    h.input
                      .class("input input-lg")
                      .attrs({
                        "data-slot": "input",
                        id: fieldIds.username.input,
                        name: "username",
                        autocomplete: "username",
                        autofocus: "",
                        "aria-invalid": fields.username._tag === "Invalid" ? "true" : undefined,
                        "aria-required": "true",
                        "aria-describedby":
                          usernameErrors.length > 0
                            ? fieldIds.username.error
                            : serverErrorShown
                              ? "login-status-error"
                              : undefined,
                      })
                      .value(fields.username.value)
                      .on("input", ({ value }) =>
                        LoginPageMessage.UpdatedUsername({ username: value }),
                      )
                      .on("blur", () => LoginPageMessage.BlurredField({ field: "username" })),
                    usernameErrors.length > 0 &&
                      errorList({ h, id: fieldIds.username.error, errors: usernameErrors }),
                  ),
                  h.div.class("login-field").children(
                    h.label.attr("for", fieldIds.password.input).children(t("auth.password")),
                    h.input
                      .class("input input-lg")
                      .attrs({
                        "data-slot": "input",
                        id: fieldIds.password.input,
                        name: "password",
                        type: "password",
                        autocomplete: setup ? "new-password" : "current-password",
                        "aria-invalid": fields.password._tag === "Invalid" ? "true" : undefined,
                        "aria-required": "true",
                        "aria-describedby": described,
                      })
                      .value(Redacted.value(fields.password.value))
                      .on("input", ({ value }) =>
                        LoginPageMessage.UpdatedPassword({ password: Redacted.make(value) }),
                      )
                      .on("blur", () => LoginPageMessage.BlurredField({ field: "password" })),
                    passwordErrors.length > 0 &&
                      errorList({ h, id: fieldIds.password.error, errors: passwordErrors }),
                  ),
                  serverErrorShown &&
                    h.p
                      .class("error")
                      .attr("id", "login-status-error")
                      .attr("role", "alert")
                      .children(model.error),
                  h.button
                    .class("btn btn-primary btn-lg")
                    .attrs({ "data-slot": "button", "data-variant": "default", type: "submit" })
                    .disabled(h.isRunning(SubmitCredentials))
                    .children(setup ? t("auth.setup.submit") : t("auth.signIn")),
                ),
            ),
          h.div
            .class("login-server-row")
            .children(ServerSwitcher(h, { key: "login-server-switcher" })),
        ),
    );
  },
});

export const LoginPage = LoginPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(loginLayer, SubmitCredentials.layer)),
);
