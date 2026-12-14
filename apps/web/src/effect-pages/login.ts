import { createTranslator } from "@sonar/i18n";
import { Effect, Redacted, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { Router } from "sigil/router";
import { computed } from "sigil/signal";
import { homeRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { signIn, signUp } from "../lib/session.ts";
import { ui } from "./page-kit.ts";
import { type ApiFailure, AuthStatusQuery, apiFailure, sonarKeys } from "./queries.ts";
import { ServerSwitcher } from "./server-switcher.ts";

const t = createTranslator("fr");

const styles = {
  shell: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: "100dvh",
    padding: "4",
  }),
  panel: css.class({
    width: "min(400px, 100%)",
    display: "flex",
    flexDirection: "column",
    gap: "4",
    padding: "6",
  }),
  header: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
  }),
  brand: css.class({
    fontSize: "sm",
    fontWeight: "semibold",
    color: "accent",
    letterSpacing: "0.02em",
  }),
  form: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "4",
  }),
  field: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
  }),
  errorList: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    color: "danger",
    fontSize: "xs",
  }),
  serverRow: css.class({
    display: "flex",
    justifyContent: "center",
    paddingTop: "2",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
};

const fieldIds = {
  username: { input: "login-username", error: "login-username-error" },
  password: { input: "login-password", error: "login-password-error" },
} as const;

const validateUsername = (username: string, show: boolean): ReadonlyArray<string> => {
  if (!show) return [];
  if (username.length === 0) return [t("auth.username.required")];
  if (username.length > 64) return [t("auth.username.tooLong")];
  return [];
};

const validatePassword = (
  password: Redacted.Redacted<string>,
  show: boolean,
): ReadonlyArray<string> => {
  if (!show) return [];
  const raw = Redacted.value(password);
  if (raw.length === 0) return [t("auth.password.required")];
  if (raw.length > 256) return [t("auth.password.tooLong")];
  return [];
};

const failureMessage = (error: ApiFailure, mode: "login" | "setup"): string => {
  if (error.status === 429) return t("auth.tooManyAttempts");
  if (error.status === 0) return t("error.network");
  return mode === "setup" ? t("auth.setup.failed") : t("auth.invalid");
};

const LoginState = State({
  Idle: {
    username: Schema.String,
    password: Schema.Redacted(Schema.String),
    touchedUsername: Schema.Boolean,
    touchedPassword: Schema.Boolean,
    submitted: Schema.Boolean,
    error: Schema.String,
  },
  Submitting: {
    username: Schema.String,
    password: Schema.Redacted(Schema.String),
    mode: Schema.Literals(["login", "setup"]),
  },
});

const LoginEvent = Event({
  UpdatedUsername: { username: Schema.String },
  UpdatedPassword: { password: Schema.Redacted(Schema.String) },
  BlurredField: { field: Schema.Literals(["username", "password"]) },
  Submitted: { mode: Schema.Literals(["login", "setup"]) },
  $Succeeded: {},
  $Failed: { message: Schema.String },
});

const loginMachine = Machine.make({
  name: "login-form",
  state: LoginState,
  event: LoginEvent,
  initial: () =>
    LoginState.Idle({
      username: "",
      password: Redacted.make(""),
      touchedUsername: false,
      touchedPassword: false,
      submitted: false,
      error: "",
    }),
})
  .on(LoginState.Idle, LoginEvent.UpdatedUsername, ({ state, event }) =>
    LoginState.Idle({ ...state, username: event.username, error: "" }),
  )
  .on(LoginState.Idle, LoginEvent.UpdatedPassword, ({ state, event }) =>
    LoginState.Idle({ ...state, password: event.password, error: "" }),
  )
  .on(LoginState.Idle, LoginEvent.BlurredField, ({ state, event }) =>
    LoginState.Idle({
      ...state,
      touchedUsername: event.field === "username" ? true : state.touchedUsername,
      touchedPassword: event.field === "password" ? true : state.touchedPassword,
    }),
  )
  .on(LoginState.Idle, LoginEvent.Submitted, ({ state, event }) => {
    const userErrs = validateUsername(state.username, true);
    const passErrs = validatePassword(state.password, true);
    if (userErrs.length > 0 || passErrs.length > 0) {
      return LoginState.Idle({
        ...state,
        touchedUsername: true,
        touchedPassword: true,
        submitted: true,
        error: "",
      });
    }
    return LoginState.Submitting({
      username: state.username.trim(),
      password: state.password,
      mode: event.mode,
    });
  })
  .task(
    LoginState.Submitting,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const router = yield* Router;
        yield* Effect.tryPromise({
          try: () =>
            state.mode === "setup"
              ? signUp({ username: state.username, password: Redacted.value(state.password) })
              : signIn({ username: state.username, password: Redacted.value(state.password) }),
          catch: apiFailure,
        });
        yield* reactivity.invalidate([sonarKeys("auth")]);
        yield* router.navigate(homeRoute);
      }),
    {
      onSuccess: () => LoginEvent.$Succeeded,
      onFailure: (error, { state }) =>
        LoginEvent.$Failed({ message: failureMessage(error, state.mode) }),
    },
  )
  .on(LoginState.Submitting, LoginEvent.$Succeeded, ({ state }) =>
    LoginState.Idle({
      username: state.username,
      password: Redacted.make(""),
      touchedUsername: false,
      touchedPassword: false,
      submitted: false,
      error: "",
    }),
  )
  .on(LoginState.Submitting, LoginEvent.$Failed, ({ state, event }) =>
    LoginState.Idle({
      username: state.username,
      password: state.password,
      touchedUsername: true,
      touchedPassword: true,
      submitted: true,
      error: event.message,
    }),
  );

export const LoginPage = component(() =>
  Effect.gen(function* () {
    const status = yield* AuthStatusQuery.use(() => ({}));
    const form = yield* useMachine(loginMachine);

    const setup = computed(() => {
      const current = status();
      return (
        AsyncResult.isSuccess(current) &&
        current.value.setupRequired &&
        !current.value.authenticated
      );
    });

    const submitting = computed(() => form.matches("Submitting"));
    const username = form.select((state) => state.username);
    const password = form.select((state) => Redacted.value(state.password));
    const serverError = form.select((state) => (state._tag === "Idle" ? state.error : ""));

    const usernameErrors = computed(() => {
      const state = form.state();
      if (state._tag !== "Idle") return [];
      return validateUsername(state.username, state.touchedUsername || state.submitted);
    });

    const passwordErrors = computed(() => {
      const state = form.state();
      if (state._tag !== "Idle") return [];
      return validatePassword(state.password, state.touchedPassword || state.submitted);
    });

    return h.div(
      { class: `login-shell ${styles.shell}` },
      h.div(
        { class: `ui-card login-panel ${ui.card} ${styles.panel}`, "data-slot": "card" },
        h.div(
          { class: `ui-card-header ${styles.header}`, "data-slot": "card-header" },
          h.span({ class: `login-brand ${styles.brand}` }, "sonar"),
          h.h1({ class: `ui-card-title ${ui.pageTitle}`, "data-slot": "card-title" }, () =>
            setup() ? t("auth.setup.title") : t("auth.signIn"),
          ),
          h.p({ class: `ui-card-description ${ui.muted}`, "data-slot": "card-description" }, () =>
            setup() ? t("auth.setup.description") : t("auth.tagline"),
          ),
        ),
        h.div(
          { class: "ui-card-content", "data-slot": "card-content" },
          h.form(
            {
              class: `login-form ${styles.form}`,
              novalidate: true,
              onSubmit: (event) => {
                event.preventDefault();
                form.send.Submitted({ mode: setup() ? "setup" : "login" });
              },
            },
            h.div(
              { class: `login-field ${styles.field}` },
              h.label({ for: fieldIds.username.input, class: ui.label }, t("auth.username")),
              h.input({
                class: `input input-lg ${ui.input}`,
                "data-slot": "input",
                id: fieldIds.username.input,
                name: "username",
                autocomplete: "username",
                autofocus: true,
                "aria-invalid": () => (usernameErrors().length > 0 ? "true" : undefined),
                "aria-required": "true",
                "aria-describedby": () =>
                  usernameErrors().length > 0
                    ? fieldIds.username.error
                    : serverError().length > 0
                      ? "login-status-error"
                      : undefined,
                value: username,
                onInput: (event) =>
                  form.send.UpdatedUsername({ username: event.currentTarget.value }),
                onBlur: () => form.send.BlurredField({ field: "username" }),
              }),
              Show({
                when: () => usernameErrors().length > 0,
                children: () =>
                  h.ul(
                    { class: `field-error ${styles.errorList}`, id: fieldIds.username.error },
                    () => usernameErrors().map((message) => h.li(message)),
                  ),
              }),
            ),
            h.div(
              { class: `login-field ${styles.field}` },
              h.label({ for: fieldIds.password.input, class: ui.label }, t("auth.password")),
              h.el("input", {
                class: `input input-lg ${ui.input}`,
                "data-slot": "input",
                id: fieldIds.password.input,
                name: "password",
                type: "password",
                autocomplete: () => (setup() ? "new-password" : "current-password"),
                "aria-invalid": () => (passwordErrors().length > 0 ? "true" : undefined),
                "aria-required": "true",
                "aria-describedby": () =>
                  passwordErrors().length > 0
                    ? fieldIds.password.error
                    : serverError().length > 0
                      ? "login-status-error"
                      : undefined,
                value: password,
                onInput: (event: Event & { readonly currentTarget: HTMLInputElement }) =>
                  form.send.UpdatedPassword({ password: Redacted.make(event.currentTarget.value) }),
                onBlur: () => form.send.BlurredField({ field: "password" }),
              }),
              Show({
                when: () => passwordErrors().length > 0,
                children: () =>
                  h.ul(
                    { class: `field-error ${styles.errorList}`, id: fieldIds.password.error },
                    () => passwordErrors().map((message) => h.li(message)),
                  ),
              }),
            ),
            Show({
              when: () => serverError().length > 0,
              children: () =>
                h.p(
                  { class: `error ${ui.error}`, id: "login-status-error", role: "alert" },
                  serverError,
                ),
            }),
            h.button(
              {
                class: `btn btn-primary btn-lg ${ui.btn} ${ui.btnPrimary}`,
                "data-slot": "button",
                "data-variant": "default",
                type: "submit",
                disabled: submitting,
              },
              () => (setup() ? t("auth.setup.submit") : t("auth.signIn")),
            ),
          ),
        ),
        h.div({ class: `login-server-row ${styles.serverRow}` }, ServerSwitcher()),
      ),
    );
  }),
);
