import { Command, Component, Query, UiSchema, Validation } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ShowToast } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, SkeletonRows } from "./page-kit.ts";
import { ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import { UserList, UserRole } from "./schemas.ts";

const t = createTranslator("fr");

const passwordFits = (password: Redacted.Redacted<string>): boolean =>
  Redacted.value(password).length <= 256;

const notBlank = (value: string): boolean => value.trim().length > 0;

export const CreateMemberValidation = Validation.make(
  {
    username: {
      required: t("family.username.required"),
      rules: [
        [notBlank, t("family.username.required")],
        Validation.Rule.maxLength(64, t("family.username.tooLong")),
      ],
    },
    displayName: { rules: [Validation.Rule.maxLength(128, t("family.displayName.tooLong"))] },
    password: {
      value: Schema.Redacted(Schema.String),
      required: t("family.password.required"),
      rules: [[passwordFits, t("family.password.tooLong")]],
    },
  },
  { mode: "onBlur" },
);

export const RenameMemberValidation = Validation.make(
  {
    displayName: {
      required: t("family.displayName.required"),
      rules: [
        [notBlank, t("family.displayName.required")],
        Validation.Rule.maxLength(128, t("family.displayName.tooLong")),
      ],
    },
  },
  { mode: "onBlur" },
);

export const ResetPasswordValidation = Validation.make(
  {
    password: {
      value: Schema.Redacted(Schema.String),
      required: t("family.password.required"),
      rules: [[passwordFits, t("family.password.tooLong")]],
    },
  },
  { mode: "onBlur" },
);

export class ListAccounts extends Query.Service<ListAccounts>()("sonar/web/ListAccounts", {
  args: {},
  success: UserList,
  error: ApiFailure,
  staleTime: "10 seconds",
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.users.list({ limit: 200 })).pipe(Effect.flatMap(decodeInto(UserList))),
  );
}

const formatSeen = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(date);
};

const errorList = <Msg>({
  h,
  id,
  errors,
}: {
  readonly h: Html.H<Msg>;
  readonly id: string;
  readonly errors: ReadonlyArray<string>;
}) =>
  errors.length > 0 &&
  h.ul
    .class("field-error")
    .attr("id", id)
    .children(errors.map((message, index) => h.li.key(String(index)).children(message)));

const invalidAttrs = <Value>(field: Validation.Field<Value>, errorId: string) => ({
  "aria-invalid": field._tag === "Invalid" ? ("true" as const) : undefined,
  "aria-describedby": field._tag === "Invalid" ? errorId : undefined,
});

export const FamilyAccountMessage = UiSchema.TaggedEnum({
  ClickedRename: {},
  ClickedReset: {},
  ClickedCancel: {},
  UpdatedDisplayName: { value: Schema.String },
  BlurredDisplayName: {},
  UpdatedPassword: { value: Schema.Redacted(Schema.String) },
  BlurredPassword: {},
  SubmittedRename: {},
  SubmittedReset: {},
  ClickedDelete: {},
  CanceledDelete: {},
  ConfirmedDelete: {},
  SucceededRename: {},
  SucceededReset: {},
  SucceededDelete: {},
  FailedRename: { code: Schema.String },
  FailedReset: { code: Schema.String },
  FailedDelete: { code: Schema.String },
});

export class RenameMember extends Command.Service<RenameMember>()("sonar/web/RenameMember", {
  args: { userId: Schema.String, displayName: Schema.String },
  success: FamilyAccountMessage,
  invalidates: () => [ListAccounts.entry({})],
}) {
  static readonly layer = this.toLayer(({ userId, displayName }) =>
    fetchFailure(() => api.users.update(userId, { displayName })).pipe(
      Effect.match({
        onSuccess: () => FamilyAccountMessage.SucceededRename(),
        onFailure: (failure) => FamilyAccountMessage.FailedRename({ code: failure.code }),
      }),
    ),
  );
}

export class ResetMemberPassword extends Command.Service<ResetMemberPassword>()(
  "sonar/web/ResetMemberPassword",
  {
    args: { userId: Schema.String, password: Schema.Redacted(Schema.String) },
    success: FamilyAccountMessage,
    invalidates: () => [ListAccounts.entry({})],
  },
) {
  static readonly layer = this.toLayer(({ userId, password }) =>
    fetchFailure(() => api.users.update(userId, { password: Redacted.value(password) })).pipe(
      Effect.match({
        onSuccess: () => FamilyAccountMessage.SucceededReset(),
        onFailure: (failure) => FamilyAccountMessage.FailedReset({ code: failure.code }),
      }),
    ),
  );
}

export class DeleteMember extends Command.Service<DeleteMember>()("sonar/web/DeleteMember", {
  args: { userId: Schema.String },
  success: FamilyAccountMessage,
  invalidates: () => [ListAccounts.entry({})],
}) {
  static readonly layer = this.toLayer(({ userId }) =>
    fetchFailure(() => api.users.remove(userId)).pipe(
      Effect.match({
        onSuccess: () => FamilyAccountMessage.SucceededDelete(),
        onFailure: (failure) => FamilyAccountMessage.FailedDelete({ code: failure.code }),
      }),
    ),
  );
}

const failureToast = (input: {
  readonly code: string;
  readonly name: string;
  readonly fallback: string;
}) => {
  if (input.code === "user_not_found") {
    return ShowToast.make({
      message: t("family.failed.missing", { name: input.name }),
      tone: "danger",
    });
  }
  if (input.code === "unauthenticated") {
    return ShowToast.make({ message: t("family.failed.signedOut"), tone: "danger" });
  }
  return ShowToast.make({ message: input.fallback, tone: "danger" });
};

const FamilyAccountProps = Schema.Struct({
  id: Schema.String,
  username: Schema.String,
  displayName: Schema.String,
  role: UserRole,
  lastSeenAt: Schema.NullOr(Schema.String),
});

const emptyRename = RenameMemberValidation.init({ displayName: "" });
const emptyReset = ResetPasswordValidation.init({ password: Redacted.make("") });

const FamilyAccountRowNoDeps = Html.component({
  name: "FamilyAccountRow",
  props: FamilyAccountProps,
  model: Schema.Struct({
    editing: Schema.Literals(["none", "rename", "reset"]),
    rename: RenameMemberValidation.State,
    reset: ResetPasswordValidation.State,
    confirmingDelete: Schema.Boolean,
  }),
  message: FamilyAccountMessage,
  restore: false,
}).make({
  init: () => ({
    editing: "none",
    rename: emptyRename,
    reset: emptyReset,
    confirmingDelete: false,
  }),
  update: {
    ClickedRename: ($) =>
      $.evolve({
        editing: "rename",
        rename: RenameMemberValidation.init({ displayName: $.props.displayName }),
      }),
    ClickedReset: ($) => $.evolve({ editing: "reset", reset: emptyReset }),
    ClickedCancel: ($) => $.evolve({ editing: "none", rename: emptyRename, reset: emptyReset }),
    UpdatedDisplayName: ($, { value }) =>
      $.evolve({ rename: (form) => RenameMemberValidation.change(form, "displayName", value) }),
    BlurredDisplayName: ($) =>
      $.evolve({ rename: (form) => RenameMemberValidation.blur(form, "displayName") }),
    UpdatedPassword: ($, { value }) =>
      $.evolve({ reset: (form) => ResetPasswordValidation.change(form, "password", value) }),
    BlurredPassword: ($) =>
      $.evolve({ reset: (form) => ResetPasswordValidation.blur(form, "password") }),
    SubmittedRename: ($) => {
      const rename = RenameMemberValidation.submit($.model.rename);
      return Option.match(RenameMemberValidation.validate(rename).value, {
        onNone: () => $.evolve({ rename }),
        onSome: ({ displayName }) =>
          $.evolve({ rename }).run(
            RenameMember.make({ userId: $.props.id, displayName: displayName.trim() }),
          ),
      });
    },
    SubmittedReset: ($) => {
      const reset = ResetPasswordValidation.submit($.model.reset);
      return Option.match(ResetPasswordValidation.validate(reset).value, {
        onNone: () => $.evolve({ reset }),
        onSome: ({ password }) =>
          $.evolve({ reset }).run(ResetMemberPassword.make({ userId: $.props.id, password })),
      });
    },
    ClickedDelete: ($) => $.evolve({ confirmingDelete: true }),
    CanceledDelete: ($) => $.evolve({ confirmingDelete: false }),
    ConfirmedDelete: ($) =>
      $.evolve({ confirmingDelete: false }).run(DeleteMember.make({ userId: $.props.id })),
    SucceededRename: ($) =>
      $.evolve({ editing: "none", rename: emptyRename }).run(
        ShowToast.make({ message: t("family.rename.done"), tone: "success" }),
      ),
    SucceededReset: ($) =>
      $.evolve({ editing: "none", reset: emptyReset }).run(
        ShowToast.make({
          message: t("family.reset.done", { name: $.props.displayName }),
          tone: "success",
        }),
      ),
    SucceededDelete: ($) =>
      $.run(
        ShowToast.make({
          message: t("family.delete.done", { name: $.props.displayName }),
          tone: "success",
        }),
      ),
    FailedRename: ($, { code }) =>
      $.run(failureToast({ code, name: $.props.displayName, fallback: t("family.rename.failed") })),
    FailedReset: ($, { code }) =>
      $.run(failureToast({ code, name: $.props.displayName, fallback: t("family.reset.failed") })),
    FailedDelete: ($, { code }) =>
      $.run(failureToast({ code, name: $.props.displayName, fallback: t("family.delete.failed") })),
  },
  view: (h, model) => {
    const account = h.props;
    const name = account.displayName;
    const ids = {
      rename: `family-rename-${account.id}`,
      renameError: `family-rename-${account.id}-error`,
      reset: `family-reset-${account.id}`,
      resetHint: `family-reset-${account.id}-hint`,
      resetError: `family-reset-${account.id}-error`,
    };
    const busy = h.isRunning(RenameMember) || h.isRunning(ResetMemberPassword);
    const seen =
      account.lastSeenAt === null
        ? t("family.neverSeen")
        : t("family.lastSeen", { date: formatSeen(account.lastSeenAt) });
    const summary = h.div.class("row family-account").children(
      h.div.class("title").children(h.span(name), h.small(`@${account.username} · ${seen}`)),
      h.span
        .class("chip")
        .attr("data-kind", account.role === "owner" ? "gen" : "ctx")
        .children(account.role === "owner" ? t("family.role.owner") : t("family.role.member")),
      account.role === "member" &&
        model.editing === "none" &&
        h.div
          .class("family-actions")
          .children(
            h.button
              .attr("type", "button")
              .class("btn btn-ghost btn-sm")
              .attr("aria-label", t("family.rename.aria", { name }))
              .on("click", FamilyAccountMessage.ClickedRename())
              .children(t("family.rename")),
            h.button
              .attr("type", "button")
              .class("btn btn-ghost btn-sm")
              .attr("aria-label", t("family.reset.aria", { name }))
              .on("click", FamilyAccountMessage.ClickedReset())
              .children(t("family.reset")),
            h.button
              .attr("type", "button")
              .class("btn btn-danger btn-sm")
              .attr("aria-label", t("family.delete.aria", { name }))
              .disabled(h.isRunning(DeleteMember))
              .on("click", FamilyAccountMessage.ClickedDelete())
              .children(t("family.delete")),
          ),
    );

    const renameField = RenameMemberValidation.validate(model.rename).fields.displayName;
    const renameErrors = renameField._tag === "Invalid" ? renameField.errors : [];
    const renameForm =
      model.editing === "rename" &&
      h.form
        .class("family-edit inline-form")
        .attr("novalidate", "")
        .on("submit", FamilyAccountMessage.SubmittedRename())
        .children(
          h.label
            .class("visually-hidden")
            .attr("for", ids.rename)
            .children(t("family.rename.label", { name })),
          h.input
            .class("input")
            .attrs({
              id: ids.rename,
              autocomplete: "off",
              ...invalidAttrs(renameField, ids.renameError),
            })
            .value(renameField.value)
            .on("input", ({ value }) => FamilyAccountMessage.UpdatedDisplayName({ value }))
            .on("blur", () => FamilyAccountMessage.BlurredDisplayName()),
          h.button
            .attr("type", "submit")
            .class("btn btn-primary btn-sm")
            .disabled(busy)
            .children(t("family.rename.save")),
          h.button
            .attr("type", "button")
            .class("btn btn-ghost btn-sm")
            .on("click", FamilyAccountMessage.ClickedCancel())
            .children(t("family.cancel")),
          errorList({ h, id: ids.renameError, errors: renameErrors }),
        );

    const resetField = ResetPasswordValidation.validate(model.reset).fields.password;
    const resetErrors = resetField._tag === "Invalid" ? resetField.errors : [];
    const resetForm =
      model.editing === "reset" &&
      h.form
        .class("family-edit inline-form")
        .attr("novalidate", "")
        .on("submit", FamilyAccountMessage.SubmittedReset())
        .children(
          h.label
            .class("visually-hidden")
            .attr("for", ids.reset)
            .children(t("family.reset.label", { name })),
          h.input
            .class("input")
            .attr("type", "password")
            .attrs({
              id: ids.reset,
              autocomplete: "new-password",
              "aria-invalid": resetField._tag === "Invalid" ? "true" : undefined,
              "aria-describedby":
                resetField._tag === "Invalid"
                  ? `${ids.resetHint} ${ids.resetError}`
                  : ids.resetHint,
            })
            .value(Redacted.value(resetField.value))
            .on("input", ({ value }) =>
              FamilyAccountMessage.UpdatedPassword({ value: Redacted.make(value) }),
            )
            .on("blur", () => FamilyAccountMessage.BlurredPassword()),
          h.button
            .attr("type", "submit")
            .class("btn btn-primary btn-sm")
            .disabled(busy)
            .children(t("family.reset.save")),
          h.button
            .attr("type", "button")
            .class("btn btn-ghost btn-sm")
            .on("click", FamilyAccountMessage.ClickedCancel())
            .children(t("family.cancel")),
          h.small.class("muted").attr("id", ids.resetHint).children(t("family.reset.hint")),
          errorList({ h, id: ids.resetError, errors: resetErrors }),
        );

    return h.li.class("family-item").children(
      summary,
      renameForm,
      resetForm,
      account.role === "member" &&
        ConfirmDialog(h, {
          key: `family-delete-${account.id}`,
          open: model.confirmingDelete,
          title: t("family.delete.title", { name }),
          description: t("family.delete.description"),
          confirmLabel: t("family.delete.confirm"),
          tone: "danger",
          onConfirm: FamilyAccountMessage.ConfirmedDelete(),
          onCancel: FamilyAccountMessage.CanceledDelete(),
        }),
    );
  },
});

export const FamilyAccountRow = FamilyAccountRowNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(RenameMember.layer, ResetMemberPassword.layer, DeleteMember.layer),
  ),
);

const CreateField = Schema.Literals(["username", "displayName"]);

export const SettingsFamilyMessage = UiSchema.TaggedEnum({
  UpdatedField: { name: CreateField, value: Schema.String },
  UpdatedPassword: { value: Schema.Redacted(Schema.String) },
  BlurredField: { name: Schema.Literals(["username", "displayName", "password"]) },
  SubmittedCreate: {},
  SucceededCreate: { name: Schema.String },
  FailedCreate: { taken: Schema.Boolean },
  ClickedRetry: {},
});

export class CreateMember extends Command.Service<CreateMember>()("sonar/web/CreateMember", {
  args: {
    username: Schema.String,
    displayName: Schema.NullOr(Schema.String),
    password: Schema.Redacted(Schema.String),
  },
  success: SettingsFamilyMessage,
  invalidates: () => [ListAccounts.entry({})],
}) {
  static readonly layer = this.toLayer(({ username, displayName, password }) =>
    fetchFailure(() =>
      api.users.create({
        username,
        password: Redacted.value(password),
        ...(displayName === null ? {} : { displayName }),
      }),
    ).pipe(
      Effect.match({
        onSuccess: (user) => SettingsFamilyMessage.SucceededCreate({ name: user.displayName }),
        onFailure: (failure) =>
          SettingsFamilyMessage.FailedCreate({ taken: failure.code === "username_taken" }),
      }),
    ),
  );
}

class RetryAccounts extends Command.Service<RetryAccounts>()("sonar/web/RetryAccounts", {
  args: {},
  invalidates: () => [ListAccounts.entry({})],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

const emptyCreate = CreateMemberValidation.init({
  username: "",
  displayName: "",
  password: Redacted.make(""),
});

const createIds = {
  username: { input: "family-new-username", error: "family-new-username-error" },
  displayName: { input: "family-new-display-name", error: "family-new-display-name-error" },
  password: { input: "family-new-password", error: "family-new-password-error" },
};

const SettingsFamilyNoDeps = Html.component({
  name: "SettingsFamily",
  model: Schema.Struct({ form: CreateMemberValidation.State }),
  message: SettingsFamilyMessage,
  restore: false,
  queries: { accounts: { query: ListAccounts, args: () => ({}) } },
}).make({
  init: () => ({ form: emptyCreate }),
  update: {
    UpdatedField: ($, { name, value }) =>
      $.evolve({ form: (form) => CreateMemberValidation.change(form, name, value) }),
    UpdatedPassword: ($, { value }) =>
      $.evolve({ form: (form) => CreateMemberValidation.change(form, "password", value) }),
    BlurredField: ($, { name }) =>
      $.evolve({ form: (form) => CreateMemberValidation.blur(form, name) }),
    SubmittedCreate: ($) => {
      const form = CreateMemberValidation.submit($.model.form);
      return Option.match(CreateMemberValidation.validate(form).value, {
        onNone: () => $.evolve({ form }),
        onSome: ({ username, displayName, password }) => {
          const trimmedName = displayName.trim();
          return $.evolve({ form }).run(
            CreateMember.make({
              username: username.trim(),
              displayName: trimmedName.length === 0 ? null : trimmedName,
              password,
            }),
          );
        },
      });
    },
    SucceededCreate: ($, { name }) =>
      $.evolve({ form: emptyCreate }).run(
        ShowToast.make({ message: t("family.create.done", { name }), tone: "success" }),
      ),
    FailedCreate: ($, { taken }) =>
      taken
        ? $.evolve({
            form: (form) =>
              CreateMemberValidation.reject(form, { username: [t("family.username.taken")] }),
          })
        : $.run(ShowToast.make({ message: t("family.create.failed"), tone: "danger" })),
    ClickedRetry: ($) => $.run(RetryAccounts.make({})),
  },
  view: (h, model) => {
    const { fields } = CreateMemberValidation.validate(model.form);
    const creating = h.isRunning(CreateMember);
    const textField = (name: "username" | "displayName", label: string) => {
      const field = fields[name];
      const errors = field._tag === "Invalid" ? field.errors : [];
      return h.div.class("family-field").children(
        h.label.attr("for", createIds[name].input).children(label),
        h.input
          .class("input")
          .attrs({
            id: createIds[name].input,
            autocomplete: "off",
            ...invalidAttrs(field, createIds[name].error),
          })
          .value(field.value)
          .disabled(creating)
          .on("input", ({ value }) => SettingsFamilyMessage.UpdatedField({ name, value }))
          .on("blur", () => SettingsFamilyMessage.BlurredField({ name })),
        errorList({ h, id: createIds[name].error, errors }),
      );
    };
    const passwordField = fields.password;
    const passwordErrors = passwordField._tag === "Invalid" ? passwordField.errors : [];

    const accounts = AsyncResult.match(h.queries.accounts, {
      onInitial: () => SkeletonRows(h, 2),
      onFailure: () =>
        LoadError(h, {
          message: t("family.loadFailed"),
          retry: SettingsFamilyMessage.ClickedRetry(),
        }),
      onSuccess: ({ value }) =>
        h.div.children(
          h.ul
            .class("family-list")
            .attr("aria-label", t("family.list"))
            .children(
              value.items.map((account) =>
                FamilyAccountRow(h, {
                  key: `family-account-${account.id}`,
                  props: {
                    id: account.id,
                    username: account.username,
                    displayName: account.displayName,
                    role: account.role,
                    lastSeenAt: account.lastSeenAt ?? null,
                  },
                }),
              ),
            ),
          value.items.every((account) => account.role === "owner") &&
            h.p.class("muted").children(t("family.empty")),
        ),
    });

    return h.div.class("settings-cards").children(
      h.div.class("panel settings-subpanel").children(accounts),
      h.form
        .class("panel settings-subpanel family-create")
        .attr("novalidate", "")
        .attr("aria-labelledby", "family-create-title")
        .on("submit", SettingsFamilyMessage.SubmittedCreate())
        .children(
          h.h3.attr("id", "family-create-title").children(t("family.create.title")),
          h.p.class("muted").children(t("family.create.hint")),
          textField("username", t("family.create.username")),
          textField("displayName", t("family.create.displayName")),
          h.div.class("family-field").children(
            h.label.attr("for", createIds.password.input).children(t("family.create.password")),
            h.input
              .class("input")
              .attr("type", "password")
              .attrs({
                id: createIds.password.input,
                autocomplete: "new-password",
                ...invalidAttrs(passwordField, createIds.password.error),
              })
              .value(Redacted.value(passwordField.value))
              .disabled(creating)
              .on("input", ({ value }) =>
                SettingsFamilyMessage.UpdatedPassword({ value: Redacted.make(value) }),
              )
              .on("blur", () => SettingsFamilyMessage.BlurredField({ name: "password" })),
            errorList({ h, id: createIds.password.error, errors: passwordErrors }),
          ),
          h.div.class("actions").children(
            h.button
              .attr("type", "submit")
              .class("btn btn-primary")
              .disabled(creating)
              .children(creating ? t("family.create.creating") : t("family.create.submit")),
          ),
        ),
    );
  },
});

export const SettingsFamily = SettingsFamilyNoDeps.pipe(
  Component.provide(Layer.mergeAll(ListAccounts.layer, CreateMember.layer, RetryAccounts.layer)),
);
