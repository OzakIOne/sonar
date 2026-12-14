import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Redacted, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { For, Show, component } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { showToast } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { UserList, type UserRole } from "./schemas.ts";

const t = createTranslator("fr");

const styles = {
  cards: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "4",
  }),
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    minWidth: "0",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexShrink: 0,
  }),
  inlineForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
    marginTop: "2",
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
  visuallyHidden: css.class({
    position: "absolute",
    width: "1px",
    height: "1px",
    padding: "0",
    margin: "-1px",
    overflow: "hidden",
    clip: "rect(0, 0, 0, 0)",
    whiteSpace: "nowrap",
    borderWidth: "0",
  }),
};

export const ListAccountsQuery = Query.make({
  name: "sonar/ListAccounts",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.users.list({ limit: 200 })).pipe(Effect.flatMap(decodeInto(UserList))),
  keys: () => [sonarKeys("auth")],
  staleTime: 10_000,
});

const formatSeen = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(date);
};

const failureToast = (input: {
  readonly code: string;
  readonly name: string;
  readonly fallback: string;
}) => {
  if (input.code === "user_not_found") {
    return showToast({
      message: t("family.failed.missing", { name: input.name }),
      tone: "danger",
    });
  }
  if (input.code === "unauthenticated") {
    return showToast({ message: t("family.failed.signedOut"), tone: "danger" });
  }
  return showToast({ message: input.fallback, tone: "danger" });
};

const validateDisplayNameRequired = (value: string, show: boolean): ReadonlyArray<string> => {
  if (!show) return [];
  if (value.trim().length === 0) return [t("family.displayName.required")];
  if (value.length > 128) return [t("family.displayName.tooLong")];
  return [];
};

const validatePasswordRequired = (
  value: Redacted.Redacted<string>,
  show: boolean,
): ReadonlyArray<string> => {
  if (!show) return [];
  const raw = Redacted.value(value);
  if (raw.length === 0) return [t("family.password.required")];
  if (raw.length > 256) return [t("family.password.tooLong")];
  return [];
};

const validateCreateUsername = (options: {
  readonly value: string;
  readonly show: boolean;
  readonly taken: boolean;
}): ReadonlyArray<string> => {
  if (options.taken) return [t("family.username.taken")];
  if (!options.show) return [];
  if (options.value.trim().length === 0) return [t("family.username.required")];
  if (options.value.length > 64) return [t("family.username.tooLong")];
  return [];
};

const validateCreateDisplayName = (value: string, show: boolean): ReadonlyArray<string> => {
  if (!show) return [];
  if (value.length > 128) return [t("family.displayName.tooLong")];
  return [];
};

export interface FamilyAccountProps {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly role: typeof UserRole.Type;
  readonly lastSeenAt: string | null;
}

const RowState = State({
  Idle: {
    editing: Schema.Literals(["none", "rename", "reset"]),
    renameValue: Schema.String,
    renameTouched: Schema.Boolean,
    resetPassword: Schema.Redacted(Schema.String),
    resetTouched: Schema.Boolean,
    confirmingDelete: Schema.Boolean,
  },
  Renaming: {
    userId: Schema.String,
    displayName: Schema.String,
    originalName: Schema.String,
  },
  Resetting: {
    userId: Schema.String,
    password: Schema.Redacted(Schema.String),
    originalName: Schema.String,
  },
  Deleting: {
    userId: Schema.String,
    originalName: Schema.String,
  },
});

const RowEvent = Event({
  OpenRename: { currentName: Schema.String },
  OpenReset: {},
  Cancel: {},
  UpdateRename: { value: Schema.String },
  BlurRename: {},
  SubmitRename: { userId: Schema.String, originalName: Schema.String },
  UpdateReset: { value: Schema.Redacted(Schema.String) },
  BlurReset: {},
  SubmitReset: { userId: Schema.String, originalName: Schema.String },
  OpenDelete: {},
  CancelDelete: {},
  ConfirmDelete: { userId: Schema.String, originalName: Schema.String },
  $DoneRename: {},
  $FailedRename: {},
  $DoneReset: {},
  $FailedReset: {},
  $DoneDelete: {},
  $FailedDelete: {},
});

const idleRow = () =>
  RowState.Idle({
    editing: "none",
    renameValue: "",
    renameTouched: false,
    resetPassword: Redacted.make(""),
    resetTouched: false,
    confirmingDelete: false,
  });

const familyAccountRowMachine = Machine.make({
  name: "family-account-row",
  state: RowState,
  event: RowEvent,
  initial: idleRow,
})
  .on(RowState.Idle, RowEvent.OpenRename, ({ state, event }) =>
    RowState.Idle({
      ...state,
      editing: "rename",
      renameValue: event.currentName,
      renameTouched: false,
    }),
  )
  .on(RowState.Idle, RowEvent.OpenReset, ({ state }) =>
    RowState.Idle({
      ...state,
      editing: "reset",
      resetPassword: Redacted.make(""),
      resetTouched: false,
    }),
  )
  .on(RowState.Idle, RowEvent.Cancel, () => idleRow())
  .on(RowState.Idle, RowEvent.UpdateRename, ({ state, event }) =>
    RowState.Idle({ ...state, renameValue: event.value }),
  )
  .on(RowState.Idle, RowEvent.BlurRename, ({ state }) =>
    RowState.Idle({ ...state, renameTouched: true }),
  )
  .on(RowState.Idle, RowEvent.SubmitRename, ({ state, event }) => {
    const errors = validateDisplayNameRequired(state.renameValue, true);
    if (errors.length > 0) {
      return RowState.Idle({ ...state, renameTouched: true });
    }
    return RowState.Renaming({
      userId: event.userId,
      displayName: state.renameValue.trim(),
      originalName: event.originalName,
    });
  })
  .task(
    RowState.Renaming,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() =>
          api.users.update(state.userId, { displayName: state.displayName }),
        );
        yield* reactivity.invalidate([sonarKeys("auth")]);
        yield* showToast({ message: t("family.rename.done"), tone: "success" });
      }).pipe(
        Effect.tapError((failure) =>
          failureToast({
            code: failure.code,
            name: state.originalName,
            fallback: t("family.rename.failed"),
          }),
        ),
      ),
    {
      onSuccess: () => RowEvent.$DoneRename,
      onFailure: () => RowEvent.$FailedRename,
    },
  )
  .on(RowState.Renaming, RowEvent.$DoneRename, () => idleRow())
  .on(RowState.Renaming, RowEvent.$FailedRename, ({ state }) =>
    RowState.Idle({
      editing: "rename",
      renameValue: state.displayName,
      renameTouched: true,
      resetPassword: Redacted.make(""),
      resetTouched: false,
      confirmingDelete: false,
    }),
  )
  .on(RowState.Idle, RowEvent.UpdateReset, ({ state, event }) =>
    RowState.Idle({ ...state, resetPassword: event.value }),
  )
  .on(RowState.Idle, RowEvent.BlurReset, ({ state }) =>
    RowState.Idle({ ...state, resetTouched: true }),
  )
  .on(RowState.Idle, RowEvent.SubmitReset, ({ state, event }) => {
    const errors = validatePasswordRequired(state.resetPassword, true);
    if (errors.length > 0) {
      return RowState.Idle({ ...state, resetTouched: true });
    }
    return RowState.Resetting({
      userId: event.userId,
      password: state.resetPassword,
      originalName: event.originalName,
    });
  })
  .task(
    RowState.Resetting,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() =>
          api.users.update(state.userId, { password: Redacted.value(state.password) }),
        );
        yield* reactivity.invalidate([sonarKeys("auth")]);
        yield* showToast({
          message: t("family.reset.done", { name: state.originalName }),
          tone: "success",
        });
      }).pipe(
        Effect.tapError((failure) =>
          failureToast({
            code: failure.code,
            name: state.originalName,
            fallback: t("family.reset.failed"),
          }),
        ),
      ),
    {
      onSuccess: () => RowEvent.$DoneReset,
      onFailure: () => RowEvent.$FailedReset,
    },
  )
  .on(RowState.Resetting, RowEvent.$DoneReset, () => idleRow())
  .on(RowState.Resetting, RowEvent.$FailedReset, ({ state }) =>
    RowState.Idle({
      editing: "reset",
      renameValue: "",
      renameTouched: false,
      resetPassword: state.password,
      resetTouched: true,
      confirmingDelete: false,
    }),
  )
  .on(RowState.Idle, RowEvent.OpenDelete, ({ state }) =>
    RowState.Idle({ ...state, confirmingDelete: true }),
  )
  .on(RowState.Idle, RowEvent.CancelDelete, ({ state }) =>
    RowState.Idle({ ...state, confirmingDelete: false }),
  )
  .on(RowState.Idle, RowEvent.ConfirmDelete, ({ event }) =>
    RowState.Deleting({ userId: event.userId, originalName: event.originalName }),
  )
  .task(
    RowState.Deleting,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() => api.users.remove(state.userId));
        yield* showToast({
          message: t("family.delete.done", { name: state.originalName }),
          tone: "success",
        });
        yield* reactivity.invalidate([sonarKeys("auth")]);
      }).pipe(
        Effect.tapError((failure) =>
          failureToast({
            code: failure.code,
            name: state.originalName,
            fallback: t("family.delete.failed"),
          }),
        ),
      ),
    {
      onSuccess: () => RowEvent.$DoneDelete,
      onFailure: () => RowEvent.$FailedDelete,
    },
  )
  .on(RowState.Deleting, RowEvent.$DoneDelete, () => idleRow())
  .on(RowState.Deleting, RowEvent.$FailedDelete, () => idleRow());

export const FamilyAccountRow = component((account: FamilyAccountProps) =>
  Effect.gen(function* () {
    const row = yield* useMachine(familyAccountRowMachine);

    const name = account.displayName;
    const ids = {
      rename: `family-rename-${account.id}`,
      renameError: `family-rename-${account.id}-error`,
      reset: `family-reset-${account.id}`,
      resetHint: `family-reset-${account.id}-hint`,
      resetError: `family-reset-${account.id}-error`,
    };

    const editing = computed(() => {
      const state = row.state();
      if (state._tag === "Idle") return state.editing;
      if (state._tag === "Renaming") return "rename";
      if (state._tag === "Resetting") return "reset";
      return "none";
    });
    const busy = computed(() => row.matches("Renaming") || row.matches("Resetting"));
    const deleting = computed(() => row.matches("Deleting"));
    const confirmingDelete = computed(() => {
      const state = row.state();
      return state._tag === "Idle" && state.confirmingDelete;
    });

    const renameValue = computed(() => {
      const state = row.state();
      if (state._tag === "Idle") return state.renameValue;
      if (state._tag === "Renaming") return state.displayName;
      return "";
    });
    const renameErrors = computed(() => {
      const state = row.state();
      if (state._tag !== "Idle") return [];
      return validateDisplayNameRequired(state.renameValue, state.renameTouched);
    });

    const resetValue = computed(() => {
      const state = row.state();
      if (state._tag === "Idle") return Redacted.value(state.resetPassword);
      if (state._tag === "Resetting") return Redacted.value(state.password);
      return "";
    });
    const resetErrors = computed(() => {
      const state = row.state();
      if (state._tag !== "Idle") return [];
      return validatePasswordRequired(state.resetPassword, state.resetTouched);
    });

    const seen =
      account.lastSeenAt === null
        ? t("family.neverSeen")
        : t("family.lastSeen", { date: formatSeen(account.lastSeenAt) });

    return h.li(
      { class: "family-item" },
      h.div(
        { class: `row family-account ${ui.rowBetween}` },
        h.div(
          { class: `title ${styles.titleCol}` },
          h.span(name),
          h.small({ class: ui.muted }, `@${account.username} · ${seen}`),
        ),
        h.div(
          { class: ui.row },
          h.span(
            {
              class: `chip ${ui.badge}`,
              "data-kind": account.role === "owner" ? "gen" : "ctx",
            },
            account.role === "owner" ? t("family.role.owner") : t("family.role.member"),
          ),
          account.role === "member"
            ? Show({
                when: () => editing() === "none",
                children: () =>
                  h.div(
                    { class: `family-actions ${styles.actions}` },
                    h.button(
                      {
                        type: "button",
                        class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                        "aria-label": t("family.rename.aria", { name }),
                        onClick: () => row.send.OpenRename({ currentName: name }),
                      },
                      t("family.rename"),
                    ),
                    h.button(
                      {
                        type: "button",
                        class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                        "aria-label": t("family.reset.aria", { name }),
                        onClick: () => row.send.OpenReset(),
                      },
                      t("family.reset"),
                    ),
                    h.button(
                      {
                        type: "button",
                        class: `btn btn-danger btn-sm ${ui.btn} ${ui.btnDanger} ${ui.btnSm}`,
                        "aria-label": t("family.delete.aria", { name }),
                        disabled: deleting,
                        onClick: () => row.send.OpenDelete(),
                      },
                      t("family.delete"),
                    ),
                  ),
              })
            : null,
        ),
      ),
      Show({
        when: () => editing() === "rename",
        children: () =>
          h.form(
            {
              class: `family-edit inline-form ${styles.inlineForm}`,
              novalidate: true,
              onSubmit: (event) => {
                event.preventDefault();
                row.send.SubmitRename({ userId: account.id, originalName: name });
              },
            },
            h.label(
              { class: `visually-hidden ${styles.visuallyHidden}`, for: ids.rename },
              t("family.rename.label", { name }),
            ),
            h.input({
              class: `input ${ui.input}`,
              id: ids.rename,
              autocomplete: "off",
              "aria-invalid": () => (renameErrors().length > 0 ? "true" : undefined),
              "aria-describedby": () => (renameErrors().length > 0 ? ids.renameError : undefined),
              value: renameValue,
              onInput: (event) => row.send.UpdateRename({ value: event.currentTarget.value }),
              onBlur: () => row.send.BlurRename(),
            }),
            h.button(
              {
                type: "submit",
                class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                disabled: busy,
              },
              t("family.rename.save"),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                onClick: () => row.send.Cancel(),
              },
              t("family.cancel"),
            ),
            Show({
              when: () => renameErrors().length > 0,
              children: () =>
                h.ul({ class: `field-error ${styles.errorList}`, id: ids.renameError }, () =>
                  renameErrors().map((message) => h.li(message)),
                ),
            }),
          ),
      }),
      Show({
        when: () => editing() === "reset",
        children: () =>
          h.form(
            {
              class: `family-edit inline-form ${styles.inlineForm}`,
              novalidate: true,
              onSubmit: (event) => {
                event.preventDefault();
                row.send.SubmitReset({ userId: account.id, originalName: name });
              },
            },
            h.label(
              { class: `visually-hidden ${styles.visuallyHidden}`, for: ids.reset },
              t("family.reset.label", { name }),
            ),
            h.input({
              class: `input ${ui.input}`,
              type: "password",
              id: ids.reset,
              autocomplete: "new-password",
              "aria-invalid": () => (resetErrors().length > 0 ? "true" : undefined),
              "aria-describedby": () =>
                resetErrors().length > 0 ? `${ids.resetHint} ${ids.resetError}` : ids.resetHint,
              value: resetValue,
              onInput: (event) =>
                row.send.UpdateReset({ value: Redacted.make(event.currentTarget.value) }),
              onBlur: () => row.send.BlurReset(),
            }),
            h.button(
              {
                type: "submit",
                class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                disabled: busy,
              },
              t("family.reset.save"),
            ),
            h.button(
              {
                type: "button",
                class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                onClick: () => row.send.Cancel(),
              },
              t("family.cancel"),
            ),
            h.small({ class: `muted ${ui.muted}`, id: ids.resetHint }, t("family.reset.hint")),
            Show({
              when: () => resetErrors().length > 0,
              children: () =>
                h.ul({ class: `field-error ${styles.errorList}`, id: ids.resetError }, () =>
                  resetErrors().map((message) => h.li(message)),
                ),
            }),
          ),
      }),
      account.role === "member"
        ? ConfirmDialog({
            open: confirmingDelete,
            title: t("family.delete.title", { name }),
            message: t("family.delete.description"),
            confirmLabel: t("family.delete.confirm"),
            danger: true,
            onConfirm: () => row.send.ConfirmDelete({ userId: account.id, originalName: name }),
            onCancel: () => row.send.CancelDelete(),
          })
        : null,
    );
  }),
);

const CreateState = State({
  Idle: {
    username: Schema.String,
    displayName: Schema.String,
    password: Schema.Redacted(Schema.String),
    touchedUsername: Schema.Boolean,
    touchedDisplayName: Schema.Boolean,
    touchedPassword: Schema.Boolean,
    submitted: Schema.Boolean,
    usernameTaken: Schema.Boolean,
  },
  Creating: {
    username: Schema.String,
    displayName: Schema.String,
    trimmedDisplayName: Schema.NullOr(Schema.String),
    password: Schema.Redacted(Schema.String),
  },
});

const CreateEvent = Event({
  UpdateField: { name: Schema.Literals(["username", "displayName"]), value: Schema.String },
  UpdatePassword: { value: Schema.Redacted(Schema.String) },
  BlurField: { name: Schema.Literals(["username", "displayName", "password"]) },
  Submit: {},
  $Created: {},
  $Failed: { taken: Schema.Boolean },
});

const initialCreate = () =>
  CreateState.Idle({
    username: "",
    displayName: "",
    password: Redacted.make(""),
    touchedUsername: false,
    touchedDisplayName: false,
    touchedPassword: false,
    submitted: false,
    usernameTaken: false,
  });

const createMemberMachine = Machine.make({
  name: "family-create-member",
  state: CreateState,
  event: CreateEvent,
  initial: initialCreate,
})
  .on(CreateState.Idle, CreateEvent.UpdateField, ({ state, event }) =>
    CreateState.Idle({
      ...state,
      username: event.name === "username" ? event.value : state.username,
      displayName: event.name === "displayName" ? event.value : state.displayName,
      usernameTaken: event.name === "username" ? false : state.usernameTaken,
    }),
  )
  .on(CreateState.Idle, CreateEvent.UpdatePassword, ({ state, event }) =>
    CreateState.Idle({ ...state, password: event.value }),
  )
  .on(CreateState.Idle, CreateEvent.BlurField, ({ state, event }) =>
    CreateState.Idle({
      ...state,
      touchedUsername: event.name === "username" ? true : state.touchedUsername,
      touchedDisplayName: event.name === "displayName" ? true : state.touchedDisplayName,
      touchedPassword: event.name === "password" ? true : state.touchedPassword,
    }),
  )
  .on(CreateState.Idle, CreateEvent.Submit, ({ state }) => {
    const userErrs = validateCreateUsername({ value: state.username, show: true, taken: false });
    const displayErrs = validateCreateDisplayName(state.displayName, true);
    const passErrs = validatePasswordRequired(state.password, true);
    if (userErrs.length > 0 || displayErrs.length > 0 || passErrs.length > 0) {
      return CreateState.Idle({
        ...state,
        touchedUsername: true,
        touchedDisplayName: true,
        touchedPassword: true,
        submitted: true,
        usernameTaken: false,
      });
    }
    const trimmedName = state.displayName.trim();
    return CreateState.Creating({
      username: state.username.trim(),
      displayName: state.displayName,
      trimmedDisplayName: trimmedName.length === 0 ? null : trimmedName,
      password: state.password,
    });
  })
  .task(
    CreateState.Creating,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        const user = yield* fetchFailure(() =>
          api.users.create({
            username: state.username,
            password: Redacted.value(state.password),
            ...(state.trimmedDisplayName === null ? {} : { displayName: state.trimmedDisplayName }),
          }),
        );
        yield* reactivity.invalidate([sonarKeys("auth")]);
        yield* showToast({
          message: t("family.create.done", { name: user.displayName }),
          tone: "success",
        });
      }).pipe(
        Effect.tapError((failure) =>
          failure.code === "username_taken"
            ? Effect.void
            : showToast({ message: t("family.create.failed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: () => CreateEvent.$Created,
      onFailure: (failure) => CreateEvent.$Failed({ taken: failure.code === "username_taken" }),
    },
  )
  .on(CreateState.Creating, CreateEvent.$Created, () => initialCreate())
  .on(CreateState.Creating, CreateEvent.$Failed, ({ state, event }) =>
    CreateState.Idle({
      username: state.username,
      displayName: state.displayName,
      password: state.password,
      touchedUsername: true,
      touchedDisplayName: true,
      touchedPassword: true,
      submitted: true,
      usernameTaken: event.taken,
    }),
  );

const createIds = {
  username: { input: "family-new-username", error: "family-new-username-error" },
  displayName: { input: "family-new-display-name", error: "family-new-display-name-error" },
  password: { input: "family-new-password", error: "family-new-password-error" },
} as const;

export const SettingsFamily = component(() =>
  Effect.gen(function* () {
    const accounts = yield* ListAccountsQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const form = yield* useMachine(createMemberMachine);

    const creating = computed(() => form.matches("Creating"));
    const usernameValue = form.select((state) => state.username);
    const displayNameValue = form.select((state) => state.displayName);
    const passwordValue = form.select((state) => Redacted.value(state.password));

    const usernameErrors = computed(() => {
      const state = form.state();
      if (state._tag !== "Idle") return [];
      return validateCreateUsername({
        value: state.username,
        show: state.touchedUsername || state.submitted,
        taken: state.usernameTaken,
      });
    });
    const displayNameErrors = computed(() => {
      const state = form.state();
      if (state._tag !== "Idle") return [];
      return validateCreateDisplayName(
        state.displayName,
        state.touchedDisplayName || state.submitted,
      );
    });
    const passwordErrors = computed(() => {
      const state = form.state();
      if (state._tag !== "Idle") return [];
      return validatePasswordRequired(state.password, state.touchedPassword || state.submitted);
    });

    const retry = () => {
      void run(reactivity.invalidate([sonarKeys("auth")]));
    };

    return h.div(
      { class: `settings-cards ${styles.cards}` },
      h.div({ class: `panel settings-subpanel ${ui.card}` }, () =>
        AsyncResult.match(accounts(), {
          onInitial: () => SkeletonRows(2),
          onFailure: () =>
            LoadError({
              message: t("family.loadFailed"),
              onRetry: retry,
            }),
          onSuccess: ({ value }) =>
            h.div(
              { class: ui.stack },
              h.ul(
                { class: `family-list ${ui.list}`, "aria-label": t("family.list") },
                For({
                  each: () => value.items,
                  key: (account) => account.id,
                  children: (account) =>
                    FamilyAccountRow({
                      id: account.id,
                      username: account.username,
                      displayName: account.displayName,
                      role: account.role,
                      lastSeenAt: account.lastSeenAt ?? null,
                    }),
                }),
              ),
              value.items.every((account) => account.role === "owner")
                ? h.p({ class: `muted ${ui.muted}` }, t("family.empty"))
                : null,
            ),
        }),
      ),
      h.form(
        {
          class: `panel settings-subpanel family-create ${ui.card} ${ui.stack}`,
          novalidate: true,
          "aria-labelledby": "family-create-title",
          onSubmit: (event) => {
            event.preventDefault();
            form.send.Submit();
          },
        },
        h.h3({ id: "family-create-title" }, t("family.create.title")),
        h.p({ class: `muted ${ui.muted}` }, t("family.create.hint")),
        h.div(
          { class: `family-field ${styles.field}` },
          h.label({ for: createIds.username.input, class: ui.label }, t("family.create.username")),
          h.input({
            class: `input ${ui.input}`,
            id: createIds.username.input,
            autocomplete: "off",
            "aria-invalid": () => (usernameErrors().length > 0 ? "true" : undefined),
            "aria-describedby": () =>
              usernameErrors().length > 0 ? createIds.username.error : undefined,
            value: usernameValue,
            disabled: creating,
            onInput: (event) =>
              form.send.UpdateField({ name: "username", value: event.currentTarget.value }),
            onBlur: () => form.send.BlurField({ name: "username" }),
          }),
          Show({
            when: () => usernameErrors().length > 0,
            children: () =>
              h.ul({ class: `field-error ${styles.errorList}`, id: createIds.username.error }, () =>
                usernameErrors().map((message) => h.li(message)),
              ),
          }),
        ),
        h.div(
          { class: `family-field ${styles.field}` },
          h.label(
            { for: createIds.displayName.input, class: ui.label },
            t("family.create.displayName"),
          ),
          h.input({
            class: `input ${ui.input}`,
            id: createIds.displayName.input,
            autocomplete: "off",
            "aria-invalid": () => (displayNameErrors().length > 0 ? "true" : undefined),
            "aria-describedby": () =>
              displayNameErrors().length > 0 ? createIds.displayName.error : undefined,
            value: displayNameValue,
            disabled: creating,
            onInput: (event) =>
              form.send.UpdateField({ name: "displayName", value: event.currentTarget.value }),
            onBlur: () => form.send.BlurField({ name: "displayName" }),
          }),
          Show({
            when: () => displayNameErrors().length > 0,
            children: () =>
              h.ul(
                { class: `field-error ${styles.errorList}`, id: createIds.displayName.error },
                () => displayNameErrors().map((message) => h.li(message)),
              ),
          }),
        ),
        h.div(
          { class: `family-field ${styles.field}` },
          h.label({ for: createIds.password.input, class: ui.label }, t("family.create.password")),
          h.input({
            class: `input ${ui.input}`,
            type: "password",
            id: createIds.password.input,
            autocomplete: "new-password",
            "aria-invalid": () => (passwordErrors().length > 0 ? "true" : undefined),
            "aria-describedby": () =>
              passwordErrors().length > 0 ? createIds.password.error : undefined,
            value: passwordValue,
            disabled: creating,
            onInput: (event) =>
              form.send.UpdatePassword({ value: Redacted.make(event.currentTarget.value) }),
            onBlur: () => form.send.BlurField({ name: "password" }),
          }),
          Show({
            when: () => passwordErrors().length > 0,
            children: () =>
              h.ul({ class: `field-error ${styles.errorList}`, id: createIds.password.error }, () =>
                passwordErrors().map((message) => h.li(message)),
              ),
          }),
        ),
        h.div(
          { class: `actions ${styles.actions}` },
          h.button(
            {
              type: "submit",
              class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
              disabled: creating,
            },
            () => (creating() ? t("family.create.creating") : t("family.create.submit")),
          ),
        ),
      ),
    );
  }),
);
