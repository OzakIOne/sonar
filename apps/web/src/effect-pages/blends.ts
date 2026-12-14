import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component, Show } from "sigil/render";
import { blendRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { fetchFailure, sonarKeys } from "./queries.ts";
import { TasteBlendCreated } from "./schemas.ts";
import { ConsentExplanation, expiryLabel, InvitationShare } from "./social-kit.ts";
import { MyTasteBlendsQuery } from "./social-queries.ts";

const t = createTranslator("fr");

const usernameId = "blend-recipient";
const usernameErrorId = "blend-recipient-error";
const consentId = "blend-invite-consent";
const consentErrorId = "blend-invite-consent-error";

const styles = {
  columns: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
    gap: "5",
    alignItems: "start",
  }),
  check: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    fontSize: "sm",
    cursor: "pointer",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    padding: "3",
    borderRadius: "sm",
    backgroundColor: "surface1",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
  }),
};

export const blendPath = (blendId: string): string => blendRoute.href({ params: { blendId } });

const validateUsername = (value: string): string | null => {
  const trimmed = value.trim();
  if (trimmed.length === 0) return t("social.usernameRequired");
  if (trimmed.length > 64) return t("social.usernameTooLong");
  return null;
};

const validateConsent = (checked: boolean): string | null =>
  checked ? null : t("blends.consentRequired");

const BlendsState = Schema.Struct({
  username: Schema.String,
  consent: Schema.Boolean,
  submitted: Schema.Boolean,
  inviting: Schema.Boolean,
  inviteFailed: Schema.Boolean,
  invited: Schema.NullOr(TasteBlendCreated),
  revoke: Schema.NullOr(Schema.String),
  revoking: Schema.Boolean,
  revokeFailed: Schema.Boolean,
});

const blendsMachine = valueMachine({
  name: "blends-page",
  schema: BlendsState,
  initial: {
    username: "",
    consent: false,
    submitted: false,
    inviting: false,
    inviteFailed: false,
    invited: null,
    revoke: null,
    revoking: false,
    revokeFailed: false,
  },
  events: {
    UpdatedRecipient: { value: Schema.String },
    ToggledConsent: { checked: Schema.Boolean },
    SubmittedInvalid: {},
    StartedInvite: {},
    SucceededInvite: { created: TasteBlendCreated },
    FailedInvite: {},
    ClickedRevoke: { blendId: Schema.String },
    CancelledRevoke: {},
    StartedRevoke: {},
    SucceededRevoke: {},
    FailedRevoke: {},
  },
  on: {
    UpdatedRecipient: (state, { value }) => ({
      ...state,
      username: value,
      inviteFailed: false,
    }),
    ToggledConsent: (state, { checked }) => ({ ...state, consent: checked }),
    SubmittedInvalid: (state) => ({ ...state, submitted: true }),
    StartedInvite: (state) => ({
      ...state,
      submitted: true,
      inviting: true,
      inviteFailed: false,
      invited: null,
    }),
    SucceededInvite: (state, { created }) => ({
      ...state,
      inviting: false,
      invited: created,
      username: "",
      consent: false,
      submitted: false,
    }),
    FailedInvite: (state) => ({ ...state, inviting: false, inviteFailed: true }),
    ClickedRevoke: (state, { blendId }) => ({ ...state, revoke: blendId, revokeFailed: false }),
    CancelledRevoke: (state) => ({ ...state, revoke: null }),
    StartedRevoke: (state) => ({ ...state, revoking: true }),
    SucceededRevoke: (state) => ({ ...state, revoking: false, revoke: null }),
    FailedRevoke: (state) => ({ ...state, revoking: false, revoke: null, revokeFailed: true }),
  },
});

const BlendsSignedIn = component((props: { readonly viewerId: string }) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const state = yield* useMachine(blendsMachine);

    const blendsResult = yield* MyTasteBlendsQuery.use(() => ({ viewerId: props.viewerId }));

    const submitInvite = (): void => {
      const current = state.value();
      if (current.inviting) return;
      if (validateUsername(current.username) !== null || !current.consent) {
        state.send.SubmittedInvalid();
        return;
      }
      const recipientUsername = current.username.trim();
      state.send.StartedInvite();
      void run(
        fetchFailure(() => api.social.tasteBlends.invite({ recipientUsername })).pipe(
          Effect.matchEffect({
            onSuccess: (created) =>
              Effect.gen(function* () {
                state.send.SucceededInvite({ created });
                yield* reactivity.invalidate([sonarKeys("blends")]);
              }),
            onFailure: () =>
              Effect.sync(() => {
                state.send.FailedInvite();
              }),
          }),
        ),
      );
    };

    const confirmRevoke = (): void => {
      const current = state.value();
      const blendId = current.revoke;
      if (blendId === null || current.revoking) return;
      state.send.StartedRevoke();
      void run(
        fetchFailure(() => api.social.tasteBlends.revoke(blendId)).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.SucceededRevoke();
                yield* reactivity.invalidate([sonarKeys("blends")]);
              }),
            onFailure: () =>
              Effect.sync(() => {
                state.send.FailedRevoke();
              }),
          }),
        ),
      );
    };

    const usernameError = () =>
      state.value().submitted ? validateUsername(state.value().username) : null;
    const consentError = () =>
      state.value().submitted ? validateConsent(state.value().consent) : null;

    const inviteForm = h.form(
      {
        class: `panel social-form ${ui.card} ${ui.stack}`,
        novalidate: true,
        "aria-labelledby": "blends-invite-title",
        onSubmit: (event) => {
          event.preventDefault();
          submitInvite();
        },
      },
      h.h2({ id: "blends-invite-title", class: ui.sectionTitle }, t("blends.inviteTitle")),
      ConsentExplanation({ id: "blends-consent-title" }),
      h.label({ for: usernameId, class: ui.label }, t("social.usernameLabel")),
      h.el("input", {
        id: usernameId,
        class: `input ${ui.input}`,
        autocomplete: "off",
        autocapitalize: "none",
        spellcheck: false,
        "aria-invalid": () => (usernameError() !== null ? "true" : "false"),
        "aria-describedby": () => (usernameError() !== null ? usernameErrorId : undefined),
        value: () => state.value().username,
        onInput: (event: Event & { readonly currentTarget: HTMLInputElement }) =>
          state.send.UpdatedRecipient({ value: event.currentTarget.value }),
      }),
      h.p(
        { id: usernameErrorId, class: `field-error ${ui.error}`, "aria-live": "polite" },
        () => usernameError() ?? "",
      ),
      h.label(
        { class: `social-check ${styles.check}` },
        h.input({
          id: consentId,
          type: "checkbox",
          "aria-invalid": () => (consentError() !== null ? "true" : "false"),
          "aria-describedby": () => (consentError() !== null ? consentErrorId : undefined),
          checked: () => state.value().consent,
          onChange: (event) => state.send.ToggledConsent({ checked: event.currentTarget.checked }),
        }),
        h.span(t("blends.consentCheck")),
      ),
      h.p(
        { id: consentErrorId, class: `field-error ${ui.error}`, "aria-live": "polite" },
        () => consentError() ?? "",
      ),
      h.button(
        {
          type: "submit",
          class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
          disabled: () => state.value().inviting,
        },
        () => (state.value().inviting ? t("blends.inviting") : t("blends.inviteSubmit")),
      ),
      Show({
        when: () => state.value().inviteFailed,
        children: h.p({ class: `error ${ui.error}`, role: "alert" }, t("blends.inviteFailed")),
      }),
      Show({
        when: () => state.value().invited,
        children: (invited) =>
          h.div(
            { class: `social-created ${ui.stack}`, role: "status" },
            h.p(t("blends.invited")),
            InvitationShare({
              invitationId: invited().blendId,
              path: blendPath(invited().blendId),
              expiresAt: invited().expiresAt,
            }),
            h.a(
              {
                class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                href: blendPath(invited().blendId),
              },
              t("blends.openInvited"),
            ),
          ),
      }),
    );

    const listsView = () =>
      AsyncResult.match(blendsResult(), {
        onInitial: () => SkeletonRows(3),
        onFailure: () => LoadError({ message: t("social.loadFailed") }),
        onSuccess: ({ value }) => {
          if (value.items.length === 0) {
            return EmptyState({ title: t("blends.emptyTitle"), text: t("blends.emptyBody") });
          }
          const active = value.items.flatMap((item) => (item.kind === "active" ? [item] : []));
          const received = value.items.flatMap((item) =>
            item.kind === "pending_received" ? [item] : [],
          );
          const sent = value.items.flatMap((item) => (item.kind === "pending_sent" ? [item] : []));
          const revokeButton = (blendId: string, label: string) =>
            h.button(
              {
                type: "button",
                class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                disabled: () => state.value().revoking,
                onClick: () => state.send.ClickedRevoke({ blendId }),
              },
              label,
            );
          return h.div(
            { class: `social-lists ${ui.section}` },
            received.length > 0
              ? h.section(
                  { class: ui.section, "aria-labelledby": "blends-received" },
                  h.h2(
                    { id: "blends-received", class: ui.sectionTitle },
                    t("blends.receivedTitle"),
                  ),
                  h.ul(
                    { class: `social-list ${ui.list}` },
                    ...received.map((item) =>
                      h.li(
                        { class: `social-row ${styles.row}` },
                        h.div(
                          h.strong(t("blends.receivedItem", { name: item.inviter.displayName })),
                          h.p({ class: `muted ${ui.muted}` }, expiryLabel(item.expiresAt)),
                        ),
                        h.a(
                          {
                            class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                            href: blendPath(item.blendId),
                          },
                          t("blends.review"),
                        ),
                      ),
                    ),
                  ),
                )
              : null,
            active.length > 0
              ? h.section(
                  { class: ui.section, "aria-labelledby": "blends-active" },
                  h.h2({ id: "blends-active", class: ui.sectionTitle }, t("blends.activeTitle")),
                  h.ul(
                    { class: `social-list ${ui.list}` },
                    ...active.map((item) =>
                      h.li(
                        { class: `social-row ${styles.row}` },
                        h.strong(t("blends.activeItem", { name: item.peer.displayName })),
                        h.div(
                          { class: `social-actions ${ui.row}` },
                          h.a(
                            {
                              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                              href: blendPath(item.blendId),
                            },
                            t("blends.open"),
                          ),
                          revokeButton(item.blendId, t("blends.revoke")),
                        ),
                      ),
                    ),
                  ),
                )
              : null,
            sent.length > 0
              ? h.section(
                  { class: ui.section, "aria-labelledby": "blends-sent" },
                  h.h2({ id: "blends-sent", class: ui.sectionTitle }, t("blends.sentTitle")),
                  h.ul(
                    { class: `social-list ${ui.list}` },
                    ...sent.map((item) =>
                      h.li(
                        { class: `social-row ${styles.row}` },
                        h.div(
                          h.strong(t("blends.sentItem")),
                          h.p({ class: `muted ${ui.muted}` }, expiryLabel(item.expiresAt)),
                        ),
                        h.div(
                          { class: `social-actions ${ui.row}` },
                          h.a(
                            {
                              class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                              href: blendPath(item.blendId),
                            },
                            t("blends.open"),
                          ),
                          revokeButton(item.blendId, t("blends.cancel")),
                        ),
                      ),
                    ),
                  ),
                )
              : null,
          );
        },
      });

    return h.div(
      { class: ui.section },
      h.div(
        { class: `social-columns ${styles.columns}` },
        h.div({ class: "social-forms" }, inviteForm),
        h.div(
          { class: ui.section },
          Show({
            when: () => state.value().revokeFailed,
            children: h.p({ class: `error ${ui.error}`, role: "alert" }, t("blends.revokeFailed")),
          }),
          listsView,
        ),
      ),
      Show({
        when: () => state.value().revoke !== null,
        children: ConfirmDialog({
          open: true,
          title: t("blends.revokeTitle"),
          message: t("blends.revokeBody"),
          confirmLabel: t("blends.revoke"),
          danger: true,
          onConfirm: confirmRevoke,
          onCancel: () => state.send.CancelledRevoke(),
        }),
      }),
    );
  }),
);

export const BlendsPage = component((props: { readonly viewerId: string | null }) =>
  h.section(
    { class: `social-page ${ui.page}` },
    PageHead({ title: t("blends.title"), meta: t("blends.subtitle") }),
    props.viewerId === null
      ? h.p({ class: `muted ${ui.muted}` }, t("social.signedOut"))
      : BlendsSignedIn({ viewerId: props.viewerId }),
  ),
);
