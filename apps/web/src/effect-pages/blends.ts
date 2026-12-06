import { Command, Component, UiSchema, Validation } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { fetchFailure } from "./queries.ts";
import { TasteBlendCreated } from "./schemas.ts";
import { ConsentExplanation, expiryLabel, InvitationShare } from "./social-kit.ts";
import { blendsTag, MyTasteBlendsQuery } from "./social-queries.ts";

const t = createTranslator("fr");

const usernameId = "blend-recipient";
const usernameErrorId = "blend-recipient-error";
const consentId = "blend-invite-consent";
const consentErrorId = "blend-invite-consent-error";

export const blendPath = (blendId: string): string =>
  AppRoute.printPath(AppRoute.Blend({ params: { blendId } }));

export const BlendConsentField = {
  value: Schema.Boolean,
  required: t("blends.consentRequired"),
  isEmpty: (checked: boolean) => !checked,
};

const InviteForm = Validation.make({
  username: {
    required: t("social.usernameRequired"),
    rules: [Validation.Rule.maxLength(64, t("social.usernameTooLong"))],
  },
  consent: BlendConsentField,
});

export const BlendsMessage = UiSchema.TaggedEnum({
  UpdatedRecipient: { value: Schema.String },
  ToggledConsent: { checked: Schema.Boolean },
  SubmittedInvite: {},
  SucceededInviteTasteBlend: { created: TasteBlendCreated },
  FailedInviteTasteBlend: {},
  ClickedRevoke: { blendId: Schema.String },
  ConfirmedRevoke: {},
  CancelledRevoke: {},
  SucceededRevokeTasteBlend: {},
  FailedRevokeTasteBlend: {},
});

export class InviteTasteBlend extends Command.Service<InviteTasteBlend>()(
  "blends/InviteTasteBlend",
  {
    args: { recipientUsername: Schema.String },
    success: BlendsMessage,
    mode: "queue",
    invalidates: () => [blendsTag],
  },
) {
  static readonly layer = this.toLayer(({ recipientUsername }) =>
    fetchFailure(() => api.social.tasteBlends.invite({ recipientUsername })).pipe(
      Effect.match({
        onSuccess: (created) => BlendsMessage.SucceededInviteTasteBlend({ created }),
        onFailure: () => BlendsMessage.FailedInviteTasteBlend(),
      }),
    ),
  );
}

export class RevokeTasteBlend extends Command.Service<RevokeTasteBlend>()(
  "blends/RevokeTasteBlend",
  {
    args: { blendId: Schema.String },
    success: BlendsMessage,
    mode: "switch",
    invalidates: () => [blendsTag],
  },
) {
  static readonly layer = this.toLayer(({ blendId }) =>
    fetchFailure(() => api.social.tasteBlends.revoke(blendId)).pipe(
      Effect.match({
        onSuccess: () => BlendsMessage.SucceededRevokeTasteBlend(),
        onFailure: () => BlendsMessage.FailedRevokeTasteBlend(),
      }),
    ),
  );
}

const emptyInvite = InviteForm.init({ username: "", consent: false });

const BlendsPageDef = Html.component({
  name: "BlendsPage",
  props: Schema.Struct({ viewerId: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({
    invite: InviteForm.State,
    inviting: Schema.Boolean,
    inviteFailed: Schema.Boolean,
    invited: Schema.NullOr(TasteBlendCreated),
    revoke: Schema.NullOr(Schema.String),
    revoking: Schema.Boolean,
    revokeFailed: Schema.Boolean,
  }),
  message: BlendsMessage,
  restore: (model) => ({
    ...model,
    invite: emptyInvite,
    inviting: false,
    invited: null,
    revoke: null,
    revoking: false,
  }),
  queries: {
    blends: {
      query: MyTasteBlendsQuery,
      args: ({ props }) => (props.viewerId === null ? undefined : { viewerId: props.viewerId }),
    },
  },
});

export const BlendsPage = BlendsPageDef.make({
  init: () => ({
    invite: emptyInvite,
    inviting: false,
    inviteFailed: false,
    invited: null,
    revoke: null,
    revoking: false,
    revokeFailed: false,
  }),
  update: {
    UpdatedRecipient: ($, { value }) =>
      $.evolve({
        invite: InviteForm.change($.model.invite, "username", value),
        inviteFailed: false,
      }),
    ToggledConsent: ($, { checked }) =>
      $.evolve({ invite: InviteForm.change($.model.invite, "consent", checked) }),
    SubmittedInvite: ($) => {
      if ($.model.inviting) return $.model;
      const invite = InviteForm.submit($.model.invite);
      const values = InviteForm.validate(invite).value;
      if (Option.isNone(values) || !values.value.consent) return $.evolve({ invite });
      return $.evolve({ invite, inviting: true, inviteFailed: false, invited: null }).run(
        InviteTasteBlend.make({ recipientUsername: values.value.username.trim() }),
      );
    },
    SucceededInviteTasteBlend: ($, { created }) =>
      $.evolve({ inviting: false, invited: created, invite: emptyInvite }),
    FailedInviteTasteBlend: ($) => $.evolve({ inviting: false, inviteFailed: true }),
    ClickedRevoke: ($, { blendId }) => $.evolve({ revoke: blendId, revokeFailed: false }),
    CancelledRevoke: ($) => $.evolve({ revoke: null }),
    ConfirmedRevoke: ($) => {
      const blendId = $.model.revoke;
      if (blendId === null || $.model.revoking) return $.model;
      return $.evolve({ revoking: true }).run(RevokeTasteBlend.make({ blendId }));
    },
    SucceededRevokeTasteBlend: ($) => $.evolve({ revoking: false, revoke: null }),
    FailedRevokeTasteBlend: ($) => $.evolve({ revoking: false, revoke: null, revokeFailed: true }),
  },
  view: (h, model) => {
    const validated = InviteForm.validate(model.invite);
    const username = validated.fields.username;
    const consent = validated.fields.consent;
    const usernameInvalid = username._tag === "Invalid";
    const consentInvalid = consent._tag === "Invalid";

    const inviteForm = h.form
      .class("panel social-form")
      .attrs({ novalidate: "", "aria-labelledby": "blends-invite-title" })
      .on("submit", BlendsMessage.SubmittedInvite())
      .children(
        h.h2.attr("id", "blends-invite-title").children(t("blends.inviteTitle")),
        ConsentExplanation(h, { id: "blends-consent-title" }),
        h.label.attr("for", usernameId).children(t("social.usernameLabel")),
        h.input
          .class("input")
          .attrs({
            id: usernameId,
            autocomplete: "off",
            autocapitalize: "none",
            spellcheck: "false",
            "aria-invalid": usernameInvalid ? "true" : "false",
            "aria-describedby": usernameInvalid ? usernameErrorId : undefined,
          })
          .value(username.value)
          .on("input", ({ value }) => BlendsMessage.UpdatedRecipient({ value })),
        h.p
          .class("field-error")
          .attrs({ id: usernameErrorId, "aria-live": "polite" })
          .children(usernameInvalid ? username.errors.join(" ") : ""),
        h.label.class("social-check").children(
          h.input
            .attrs({
              id: consentId,
              type: "checkbox",
              "aria-invalid": consentInvalid ? "true" : "false",
              "aria-describedby": consentInvalid ? consentErrorId : undefined,
            })
            .checked(consent.value)
            .on("change", ({ checked }) => BlendsMessage.ToggledConsent({ checked })),
          h.span(t("blends.consentCheck")),
        ),
        h.p
          .class("field-error")
          .attrs({ id: consentErrorId, "aria-live": "polite" })
          .children(consentInvalid ? consent.errors.join(" ") : ""),
        h.button
          .attr("type", "submit")
          .class("btn btn-primary")
          .disabled(model.inviting)
          .children(model.inviting ? t("blends.inviting") : t("blends.inviteSubmit")),
        model.inviteFailed &&
          h.p.class("error").attr("role", "alert").children(t("blends.inviteFailed")),
        model.invited !== null &&
          h.div
            .class("social-created")
            .attr("role", "status")
            .children(
              h.p(t("blends.invited")),
              InvitationShare(h, {
                key: model.invited.blendId,
                props: {
                  invitationId: model.invited.blendId,
                  path: blendPath(model.invited.blendId),
                  expiresAt: model.invited.expiresAt,
                },
              }),
              h.a
                .class("btn btn-primary btn-sm")
                .attr("href", blendPath(model.invited.blendId))
                .children(t("blends.openInvited")),
            ),
      );

    const lists = AsyncResult.match(h.queries.blends, {
      onInitial: () => SkeletonRows(h, 3),
      onFailure: () => LoadError(h, { message: t("social.loadFailed") }),
      onSuccess: ({ value }) => {
        if (value.items.length === 0) {
          return EmptyState(h, { title: t("blends.emptyTitle"), text: t("blends.emptyBody") });
        }
        const active = value.items.flatMap((item) => (item.kind === "active" ? [item] : []));
        const received = value.items.flatMap((item) =>
          item.kind === "pending_received" ? [item] : [],
        );
        const sent = value.items.flatMap((item) => (item.kind === "pending_sent" ? [item] : []));
        const revokeButton = (blendId: string, label: string) =>
          h.button
            .attr("type", "button")
            .class("btn btn-ghost btn-sm")
            .disabled(model.revoking)
            .on("click", BlendsMessage.ClickedRevoke({ blendId }))
            .children(label);
        return h.div.class("social-lists").children(
          received.length > 0 &&
            h.section.attr("aria-labelledby", "blends-received").children(
              h.h2.attr("id", "blends-received").children(t("blends.receivedTitle")),
              h.ul.class("social-list").children(
                received.map((item) =>
                  h.li
                    .key(item.blendId)
                    .class("social-row")
                    .children(
                      h.div.children(
                        h.strong(t("blends.receivedItem", { name: item.inviter.displayName })),
                        h.p.class("muted").children(expiryLabel(item.expiresAt)),
                      ),
                      h.a
                        .class("btn btn-primary btn-sm")
                        .attr("href", blendPath(item.blendId))
                        .children(t("blends.review")),
                    ),
                ),
              ),
            ),
          active.length > 0 &&
            h.section.attr("aria-labelledby", "blends-active").children(
              h.h2.attr("id", "blends-active").children(t("blends.activeTitle")),
              h.ul.class("social-list").children(
                active.map((item) =>
                  h.li
                    .key(item.blendId)
                    .class("social-row")
                    .children(
                      h.strong(t("blends.activeItem", { name: item.peer.displayName })),
                      h.div
                        .class("social-actions")
                        .children(
                          h.a
                            .class("btn btn-secondary btn-sm")
                            .attr("href", blendPath(item.blendId))
                            .children(t("blends.open")),
                          revokeButton(item.blendId, t("blends.revoke")),
                        ),
                    ),
                ),
              ),
            ),
          sent.length > 0 &&
            h.section.attr("aria-labelledby", "blends-sent").children(
              h.h2.attr("id", "blends-sent").children(t("blends.sentTitle")),
              h.ul.class("social-list").children(
                sent.map((item) =>
                  h.li
                    .key(item.blendId)
                    .class("social-row")
                    .children(
                      h.div.children(
                        h.strong(t("blends.sentItem")),
                        h.p.class("muted").children(expiryLabel(item.expiresAt)),
                      ),
                      h.div
                        .class("social-actions")
                        .children(
                          h.a
                            .class("btn btn-secondary btn-sm")
                            .attr("href", blendPath(item.blendId))
                            .children(t("blends.open")),
                          revokeButton(item.blendId, t("blends.cancel")),
                        ),
                    ),
                ),
              ),
            ),
        );
      },
    });

    return h.section.class("social-page").children(
      PageHead(h, { title: t("blends.title"), meta: t("blends.subtitle") }),
      h.props.viewerId === null
        ? h.p.class("muted").children(t("social.signedOut"))
        : h.div
            .class("social-columns")
            .children(
              h.div.class("social-forms").children(inviteForm),
              h.div.children(
                model.revokeFailed &&
                  h.p.class("error").attr("role", "alert").children(t("blends.revokeFailed")),
                lists,
              ),
            ),
      ConfirmDialog(h, {
        key: "blend-revoke",
        open: model.revoke !== null,
        title: t("blends.revokeTitle"),
        description: t("blends.revokeBody"),
        confirmLabel: t("blends.revoke"),
        tone: "danger",
        onConfirm: BlendsMessage.ConfirmedRevoke(),
        onCancel: BlendsMessage.CancelledRevoke(),
      }),
    );
  },
}).pipe(
  Component.provide(
    Layer.mergeAll(MyTasteBlendsQuery.layer, InviteTasteBlend.layer, RevokeTasteBlend.layer),
  ),
);
