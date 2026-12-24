import { Effect, FiberSet, Redacted, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { For, Show, component } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { session } from "../lib/session.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { ApiTokenList } from "./schemas.ts";
import {
  apiTokenFormMachine,
  apiTokenRevokeMachine,
  copyApiTokenMachine,
} from "./settings-api-tokens-machines.ts";
import { intlLocale, t } from "../lib/locale.ts";

type ApiTokenValue = (typeof ApiTokenList.Type)["items"][number];

const titleId = "api-tokens-title";
const nameId = "api-token-name";
const scopeId = "api-token-scope";
const lifetimeId = "api-token-lifetime";
const dateFormat = new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium" });

const formatDate = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormat.format(date);
};

const styles = {
  list: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  row: css.class({
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: "3",
    flexWrap: "wrap",
    padding: "3",
    borderRadius: "sm",
    backgroundColor: "surface2",
  }),
  info: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    minWidth: "0",
    flex: "1 1 180px",
  }),
  name: css.class({ fontWeight: "semibold", overflowWrap: "anywhere" }),
  meta: css.class({ color: "fgMuted", fontSize: "xs", overflowWrap: "anywhere" }),
  form: css.class({ display: "flex", flexDirection: "column", gap: "3", paddingTop: "2" }),
  field: css.class({ display: "flex", flexDirection: "column", gap: "1.5" }),
  actions: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
  tokenBox: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    padding: "3",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "warning",
    backgroundColor: "warningSoft",
  }),
  warning: css.class({ margin: "0", fontSize: "sm", color: "warning" }),
  token: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    overflowWrap: "anywhere",
    flex: "1 1 160px",
  }),
};

const ApiTokensQuery = Query.make({
  name: "sonar/ApiTokens",
  arg: Schema.Struct({ userId: Schema.String }),
  lookup: () =>
    fetchFailure(() => api.apiTokens.list()).pipe(Effect.flatMap(decodeInto(ApiTokenList))),
  keys: () => [sonarKeys("auth")],
  staleTime: 0,
});

const errorText = (code: string): string => {
  if (code === "api_token_limit") return t("settings.apiTokens.error.limit");
  if (code === "invalid_body") return t("settings.apiTokens.error.name");
  return t("settings.apiTokens.error.generic");
};

const scopeText = (scope: ApiTokenValue["scope"]): string => {
  if (scope === "full") return t("settings.apiTokens.scopeFull");
  if (scope === "write") return t("settings.apiTokens.scopeWrite");
  return t("settings.apiTokens.scopeRead");
};

const expiryText = (expiresAt: string | null): string => {
  if (expiresAt === null) return t("settings.apiTokens.expiresNever");
  const date = formatDate(expiresAt);
  return Date.parse(expiresAt) <= Date.now()
    ? t("settings.apiTokens.expired", { date })
    : t("settings.apiTokens.expires", { date });
};

export const SettingsApiTokens = component(() =>
  Effect.gen(function* () {
    const tokens = yield* ApiTokensQuery.use(() => ({ userId: session.state().user?.id ?? "" }));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const form = yield* useMachine(apiTokenFormMachine);
    const revoke = yield* useMachine(apiTokenRevokeMachine);
    const copy = yield* useMachine(copyApiTokenMachine);

    const name = form.select((state) => state.name);
    const scope = form.select((state) => state.scope);
    const lifetime = form.select((state) => state.lifetime);
    const creating = computed(() => form.matches("Creating"));
    const revoking = computed(() => revoke.matches("Revoking"));
    const createdToken = computed(() => {
      const state = form.state();
      return state._tag === "Idle" ? state.createdToken : null;
    });
    const formError = computed(() => {
      const state = form.state();
      return state._tag === "Idle" && state.errorCode !== null ? errorText(state.errorCode) : null;
    });
    const confirming = computed(() => {
      const state = revoke.state();
      return state._tag === "Idle" ? state.confirming : null;
    });

    const tokenRow = (token: ApiTokenValue) =>
      h.li(
        { class: styles.row },
        h.div(
          { class: styles.info },
          h.span({ class: styles.name }, token.name),
          h.span({ class: styles.meta }, scopeText(token.scope)),
          h.span({ class: styles.meta }, expiryText(token.expiresAt)),
          h.span(
            { class: styles.meta },
            token.lastUsedAt === null
              ? t("settings.apiTokens.lastUsedNever")
              : t("settings.apiTokens.lastUsed", { date: formatDate(token.lastUsedAt) }),
          ),
        ),
        h.button(
          {
            type: "button",
            class: `btn btn-danger btn-sm ${ui.btnDanger} ${ui.btnSm}`,
            "aria-label": t("settings.apiTokens.revokeNamed", { name: token.name }),
            disabled: revoking,
            onClick: () => revoke.send.Request({ tokenId: token.id, name: token.name }),
          },
          t("settings.apiTokens.revoke"),
        ),
      );

    const createForm = h.form(
      {
        class: styles.form,
        novalidate: true,
        onSubmit: (event) => {
          event.preventDefault();
          form.send.Submit();
        },
      },
      h.div(
        { class: styles.field },
        h.label({ for: nameId }, t("settings.apiTokens.name")),
        h.input({
          class: `input ${ui.input}`,
          id: nameId,
          autocomplete: "off",
          maxlength: 80,
          placeholder: t("settings.apiTokens.namePlaceholder"),
          value: name,
          onInput: (event) => form.send.EditName({ value: event.currentTarget.value }),
        }),
      ),
      h.div(
        { class: styles.field },
        h.label({ for: scopeId }, t("settings.apiTokens.scope")),
        h.select(
          {
            class: `select ${ui.select}`,
            id: scopeId,
            value: scope,
            onChange: (event) => form.send.SelectScope({ value: event.currentTarget.value }),
          },
          h.option({ value: "read" }, t("settings.apiTokens.scopeRead")),
          h.option({ value: "write" }, t("settings.apiTokens.scopeWrite")),
          h.option({ value: "full" }, t("settings.apiTokens.scopeFull")),
        ),
        Show({
          when: () => scope() === "full",
          children: () =>
            h.p({ class: styles.warning, role: "note" }, t("settings.apiTokens.fullWarning")),
        }),
      ),
      h.div(
        { class: styles.field },
        h.label({ for: lifetimeId }, t("settings.apiTokens.lifetime")),
        h.select(
          {
            class: `select ${ui.select}`,
            id: lifetimeId,
            value: lifetime,
            onChange: (event) => form.send.SelectLifetime({ value: event.currentTarget.value }),
          },
          h.option({ value: "30" }, t("settings.apiTokens.lifetimeDays", { count: "30" })),
          h.option({ value: "90" }, t("settings.apiTokens.lifetimeDays", { count: "90" })),
          h.option({ value: "365" }, t("settings.apiTokens.lifetimeDays", { count: "365" })),
          h.option({ value: "never" }, t("settings.apiTokens.lifetimeNever")),
        ),
      ),
      Show({
        when: () => formError() !== null,
        children: () =>
          h.p({ class: `field-error ${ui.error}`, role: "alert" }, () => formError() ?? ""),
      }),
      h.div(
        { class: styles.actions },
        h.button(
          {
            type: "submit",
            class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
            disabled: creating,
          },
          t("settings.apiTokens.create"),
        ),
        h.a({ href: api.urls.apiDocs(), target: "_blank", rel: "noreferrer" }, () =>
          t("settings.apiTokens.docs"),
        ),
      ),
    );

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": titleId,
      },
      h.h3({ id: titleId }, t("settings.apiTokens.title")),
      h.p({ class: `muted ${ui.muted}` }, t("settings.apiTokens.hint")),
      () =>
        AsyncResult.match(tokens(), {
          onInitial: () => SkeletonRows(2),
          onFailure: () =>
            LoadError({
              message: t("settings.apiTokens.loadFailed"),
              onRetry: () => {
                void run(reactivity.invalidate([sonarKeys("auth")]));
              },
            }),
          onSuccess: ({ value }) =>
            value.items.length === 0
              ? h.p({ class: `muted ${ui.muted}` }, t("settings.apiTokens.empty"))
              : h.ul(
                  { class: styles.list, "aria-labelledby": titleId },
                  For({
                    each: () => value.items,
                    key: (token) => token.id,
                    children: tokenRow,
                  }),
                ),
        }),
      Show({
        when: createdToken,
        children: (token) =>
          h.div(
            { class: styles.tokenBox, role: "status" },
            h.p({ class: styles.warning }, t("settings.apiTokens.once")),
            h.div(
              { class: styles.actions },
              h.code({ class: styles.token }, () => Redacted.value(token())),
              h.button(
                {
                  type: "button",
                  class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                  disabled: copy.running,
                  onClick: () => copy.run(token()),
                },
                t("settings.apiTokens.copy"),
              ),
              h.button(
                {
                  type: "button",
                  class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                  onClick: () => form.send.CloseToken(),
                },
                t("settings.apiTokens.close"),
              ),
            ),
          ),
      }),
      createForm,
      Show({
        when: () => confirming() !== null,
        children: () =>
          ConfirmDialog({
            open: true,
            title: t("settings.apiTokens.revokeTitle", { name: confirming()?.name ?? "" }),
            message: t("settings.apiTokens.revokeDescription"),
            confirmLabel: t("settings.apiTokens.confirmRevoke"),
            danger: true,
            onConfirm: () => revoke.send.Confirm(),
            onCancel: () => revoke.send.Cancel(),
          }),
      }),
    );
  }),
);
