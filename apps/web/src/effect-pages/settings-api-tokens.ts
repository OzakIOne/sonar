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
const nameErrorId = "api-token-name-error";
const scopeId = "api-token-scope";
const passwordId = "api-token-password";
const passwordErrorId = "api-token-password-error";
const networksId = "api-token-networks";
const networksHelpId = "api-token-networks-help";
const networksErrorId = "api-token-networks-error";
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

type FormErrorValue = {
  readonly field: string;
  readonly code: string;
  readonly status: number;
};

const formErrorText = (error: FormErrorValue): string => {
  if (error.code === "missing_password") return t("settings.apiTokens.passwordRequired");
  if (error.code === "invalid_credentials") return t("settings.apiTokens.passwordWrong");
  if (error.code === "too_many_networks") return t("settings.apiTokens.networksTooMany");
  if (error.status === 429) return t("settings.apiTokens.passwordTooMany");
  if (error.code === "api_token_limit") return t("settings.apiTokens.error.limit");
  if (error.field === "networks" && error.code === "invalid_body") {
    return t("settings.apiTokens.networksInvalid");
  }
  if (error.code === "invalid_body") return t("settings.apiTokens.error.name");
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

const lastUsedText = (token: ApiTokenValue): string => {
  if (token.lastUsedAt === null) return t("settings.apiTokens.lastUsedNever");
  const date = formatDate(token.lastUsedAt);
  if (token.lastUsedAddress === null) return t("settings.apiTokens.lastUsed", { date });
  return t("settings.apiTokens.lastUsedWithAddress", { date, address: token.lastUsedAddress });
};

const networksText = (token: ApiTokenValue): string =>
  t("settings.apiTokens.networksLabel", {
    networks:
      token.allowedNetworks.length === 0
        ? t("settings.apiTokens.networksAll")
        : token.allowedNetworks.join(", "),
  });

const descendantCount = (tokens: ReadonlyArray<ApiTokenValue>, parentId: string): number => {
  const children = new Map<string, ReadonlyArray<string>>();
  for (const token of tokens) {
    if (token.parentId === null) continue;
    const current = children.get(token.parentId) ?? [];
    children.set(token.parentId, [...current, token.id]);
  }
  const seen = new Set<string>();
  const pending = [...(children.get(parentId) ?? [])];
  while (pending.length > 0) {
    const current = pending.pop();
    if (current === undefined || seen.has(current)) continue;
    seen.add(current);
    pending.push(...(children.get(current) ?? []));
  }
  return seen.size;
};

const revokeDescription = (dependentCount: number): string => {
  if (dependentCount <= 0) return t("settings.apiTokens.revokeDescription");
  if (dependentCount === 1) return t("settings.apiTokens.revokeDescriptionWithChildrenOne");
  return t("settings.apiTokens.revokeDescriptionWithChildrenMany", {
    count: String(dependentCount),
  });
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
    const networks = form.select((state) => state.networks);
    const password = form.select((state) => Redacted.value(state.password));
    const creating = computed(() => form.matches("Creating"));
    const revoking = computed(() => revoke.matches("Revoking"));
    const createdToken = computed(() => {
      const state = form.state();
      return state._tag === "Idle" ? state.createdToken : null;
    });
    const fieldError = (field: string) =>
      computed(() => {
        const state = form.state();
        return state._tag === "Idle" && state.error !== null && state.error.field === field
          ? formErrorText(state.error)
          : null;
      });
    const nameError = fieldError("name");
    const passwordError = fieldError("password");
    const networksError = fieldError("networks");
    const genericError = fieldError("generic");
    const confirming = computed(() => {
      const state = revoke.state();
      return state._tag === "Idle" ? state.confirming : null;
    });
    const listedTokens = computed(() => {
      const current = tokens();
      return AsyncResult.isSuccess(current) ? current.value.items : [];
    });

    const originText = (token: ApiTokenValue): string | null => {
      if (token.fromServerKey) return t("settings.apiTokens.originServerKey");
      if (token.parentId === null) return null;
      const parent = listedTokens().find((candidate) => candidate.id === token.parentId);
      return parent === undefined
        ? t("settings.apiTokens.originParentUnknown")
        : t("settings.apiTokens.originParent", { name: parent.name });
    };

    const tokenRow = (token: ApiTokenValue) =>
      h.li(
        { class: styles.row },
        h.div(
          { class: styles.info },
          h.span({ class: styles.name }, token.name),
          h.span({ class: styles.meta }, scopeText(token.scope)),
          h.span({ class: styles.meta }, expiryText(token.expiresAt)),
          h.span({ class: styles.meta }, lastUsedText(token)),
          h.span({ class: styles.meta }, networksText(token)),
          Show({
            when: () => originText(token) !== null,
            children: () => h.span({ class: styles.meta }, () => originText(token) ?? ""),
          }),
        ),
        h.button(
          {
            type: "button",
            class: `btn btn-danger btn-sm ${ui.btnDanger} ${ui.btnSm}`,
            "aria-label": t("settings.apiTokens.revokeNamed", { name: token.name }),
            disabled: revoking,
            onClick: () =>
              revoke.send.Request({
                tokenId: token.id,
                name: token.name,
                dependentCount: descendantCount(listedTokens(), token.id),
              }),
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
          "aria-invalid": () => (nameError() === null ? undefined : "true"),
          "aria-describedby": () => (nameError() === null ? undefined : nameErrorId),
          value: name,
          onInput: (event) => form.send.EditName({ value: event.currentTarget.value }),
        }),
        Show({
          when: () => nameError() !== null,
          children: () =>
            h.p(
              { id: nameErrorId, class: `field-error ${ui.error}`, role: "alert" },
              () => nameError() ?? "",
            ),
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
      Show({
        when: () => scope() === "full",
        children: () =>
          h.div(
            { class: styles.field },
            h.label({ for: passwordId }, t("settings.apiTokens.password")),
            h.input({
              class: `input ${ui.input}`,
              type: "password",
              id: passwordId,
              autocomplete: "current-password",
              maxlength: 256,
              required: true,
              "aria-invalid": () => (passwordError() === null ? undefined : "true"),
              "aria-describedby": () => (passwordError() === null ? undefined : passwordErrorId),
              value: password,
              onInput: (event) =>
                form.send.EditPassword({ password: Redacted.make(event.currentTarget.value) }),
            }),
            Show({
              when: () => passwordError() !== null,
              children: () =>
                h.p(
                  { id: passwordErrorId, class: `field-error ${ui.error}`, role: "alert" },
                  () => passwordError() ?? "",
                ),
            }),
          ),
      }),
      h.div(
        { class: styles.field },
        h.label({ for: networksId }, t("settings.apiTokens.networks")),
        h.textarea({
          class: `textarea ${ui.textarea}`,
          id: networksId,
          rows: 3,
          placeholder: t("settings.apiTokens.networksPlaceholder"),
          "aria-invalid": () => (networksError() === null ? undefined : "true"),
          "aria-describedby": () =>
            networksError() === null ? networksHelpId : `${networksHelpId} ${networksErrorId}`,
          value: networks,
          onInput: (event) => form.send.EditNetworks({ value: event.currentTarget.value }),
        }),
        h.p({ id: networksHelpId, class: styles.meta }, t("settings.apiTokens.networksHelp")),
        Show({
          when: () => networksError() !== null,
          children: () =>
            h.p(
              { id: networksErrorId, class: `field-error ${ui.error}`, role: "alert" },
              () => networksError() ?? "",
            ),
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
        when: () => genericError() !== null,
        children: () =>
          h.p({ class: `field-error ${ui.error}`, role: "alert" }, () => genericError() ?? ""),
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
            message: revokeDescription(confirming()?.dependentCount ?? 0),
            confirmLabel: t("settings.apiTokens.confirmRevoke"),
            danger: true,
            onConfirm: () => revoke.send.Confirm(),
            onCancel: () => revoke.send.Cancel(),
          }),
      }),
    );
  }),
);
