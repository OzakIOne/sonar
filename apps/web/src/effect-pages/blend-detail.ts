import { Command, Component, Router, UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { roomFailureKind } from "../lib/room-queue.ts";
import { blendPath, BlendConsentField } from "./blends.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { fetchFailure } from "./queries.ts";
import { ConsentExplanation, expiryLabel, InvitationShare } from "./social-kit.ts";
import { blendsTag, MyTasteBlendsQuery, TasteBlendResultQuery } from "./social-queries.ts";
import { TrackList } from "./track-list.ts";

const t = createTranslator("fr");

const consentId = "blend-accept-consent";
const consentErrorId = "blend-accept-consent-error";

const ConsentForm = Validation.make({ consent: BlendConsentField });
const emptyConsent = ConsentForm.init({ consent: false });

export const BlendMessage = UiSchema.TaggedEnum({
  ToggledConsent: { checked: Schema.Boolean },
  SubmittedConsent: {},
  SucceededAcceptTasteBlend: {},
  FailedAcceptTasteBlend: {},
  ClickedDecline: {},
  ClickedRevoke: {},
  ConfirmedRevoke: {},
  CancelledRevoke: {},
  SucceededRevokeTasteBlend: {},
  FailedRevokeTasteBlend: {},
});

export class AcceptTasteBlend extends Command.Service<AcceptTasteBlend>()(
  "blends/AcceptTasteBlend",
  {
    args: { blendId: Schema.String },
    success: BlendMessage,
    mode: "switch",
    invalidates: () => [blendsTag],
  },
) {
  static readonly layer = this.toLayer(({ blendId }) =>
    fetchFailure(() => api.social.tasteBlends.accept(blendId)).pipe(
      Effect.match({
        onSuccess: () => BlendMessage.SucceededAcceptTasteBlend(),
        onFailure: () => BlendMessage.FailedAcceptTasteBlend(),
      }),
    ),
  );
}

export class EndTasteBlend extends Command.Service<EndTasteBlend>()("blends/EndTasteBlend", {
  args: { blendId: Schema.String },
  success: BlendMessage,
  mode: "switch",
  invalidates: () => [blendsTag],
}) {
  static readonly layer = this.toLayer(({ blendId }) =>
    fetchFailure(() => api.social.tasteBlends.revoke(blendId)).pipe(
      Effect.match({
        onSuccess: () => BlendMessage.SucceededRevokeTasteBlend(),
        onFailure: () => BlendMessage.FailedRevokeTasteBlend(),
      }),
    ),
  );
}

const blendsRoute = AppRoute.Blends();

const BlendPageDef = Html.component({
  name: "BlendPage",
  props: Schema.Struct({ blendId: Schema.String, viewerId: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({
    consent: ConsentForm.State,
    accepting: Schema.Boolean,
    acceptFailed: Schema.Boolean,
    confirmRevoke: Schema.Boolean,
    revoking: Schema.Boolean,
    revokeFailed: Schema.Boolean,
  }),
  message: BlendMessage,
  restore: (model) => ({
    ...model,
    consent: emptyConsent,
    accepting: false,
    confirmRevoke: false,
    revoking: false,
  }),
  queries: {
    blends: {
      query: MyTasteBlendsQuery,
      args: ({ props }) => (props.viewerId === null ? undefined : { viewerId: props.viewerId }),
    },
    result: {
      query: TasteBlendResultQuery,
      args: ({ props, queries }) =>
        props.viewerId !== null &&
        AsyncResult.isSuccess(queries.blends) &&
        queries.blends.value.items.some(
          (item) => item.kind === "active" && item.blendId === props.blendId,
        )
          ? { viewerId: props.viewerId, blendId: props.blendId }
          : undefined,
    },
  },
});

export const BlendPage = BlendPageDef.make({
  init: () => ({
    consent: emptyConsent,
    accepting: false,
    acceptFailed: false,
    confirmRevoke: false,
    revoking: false,
    revokeFailed: false,
  }),
  update: {
    ToggledConsent: ($, { checked }) =>
      $.evolve({ consent: ConsentForm.change($.model.consent, "consent", checked) }),
    SubmittedConsent: ($) => {
      if ($.model.accepting) return $.model;
      const consent = ConsentForm.submit($.model.consent);
      const values = ConsentForm.validate(consent).value;
      if (Option.isNone(values) || !values.value.consent) return $.evolve({ consent });
      return $.evolve({ consent, accepting: true, acceptFailed: false }).run(
        AcceptTasteBlend.make({ blendId: $.props.blendId }),
      );
    },
    SucceededAcceptTasteBlend: ($) => $.evolve({ accepting: false, consent: emptyConsent }),
    FailedAcceptTasteBlend: ($) => $.evolve({ accepting: false, acceptFailed: true }),
    ClickedDecline: ($) => $.run(Router.push(AppRoute, blendsRoute).pipe(Command.asNoop)),
    ClickedRevoke: ($) => $.evolve({ confirmRevoke: true, revokeFailed: false }),
    CancelledRevoke: ($) => $.evolve({ confirmRevoke: false }),
    ConfirmedRevoke: ($) =>
      $.model.revoking
        ? $.model
        : $.evolve({ revoking: true }).run(EndTasteBlend.make({ blendId: $.props.blendId })),
    SucceededRevokeTasteBlend: ($) =>
      $.evolve({ revoking: false, confirmRevoke: false }).run(
        Router.push(AppRoute, blendsRoute).pipe(Command.asNoop),
      ),
    FailedRevokeTasteBlend: ($) =>
      $.evolve({ revoking: false, confirmRevoke: false, revokeFailed: true }),
  },
  view: (h, model) => {
    const backLink = h.a
      .class("btn btn-secondary")
      .attr("href", AppRoute.printPath(blendsRoute))
      .children(t("social.backToBlends"));
    const gone = h.section
      .class("social-page")
      .children(
        PageHead(h, { title: t("blend.goneTitle") }),
        h.div.class("empty-state").attr("role", "alert").children(h.p(t("blend.gone")), backLink),
      );
    if (h.props.viewerId === null) {
      return h.section
        .class("social-page")
        .children(
          PageHead(h, { title: t("blend.title") }),
          h.p.class("muted").children(t("social.signedOut")),
        );
    }
    const revokeDialog = ConfirmDialog(h, {
      key: "blend-revoke",
      open: model.confirmRevoke,
      title: t("blends.revokeTitle"),
      description: t("blends.revokeBody"),
      confirmLabel: t("blends.revoke"),
      tone: "danger",
      onConfirm: BlendMessage.ConfirmedRevoke(),
      onCancel: BlendMessage.CancelledRevoke(),
    });
    const revokeButton = (label: string) =>
      h.button
        .attr("type", "button")
        .class("btn btn-danger")
        .disabled(model.revoking)
        .on("click", BlendMessage.ClickedRevoke())
        .children(label);
    const revokeFailure =
      model.revokeFailed &&
      h.p.class("error").attr("role", "alert").children(t("blends.revokeFailed"));

    return AsyncResult.match(h.queries.blends, {
      onInitial: () =>
        h.section
          .class("social-page")
          .attr("aria-busy", "true")
          .children(PageHead(h, { title: t("blend.title") }), SkeletonRows(h, 3)),
      onFailure: () =>
        h.section
          .class("social-page")
          .children(
            PageHead(h, { title: t("blend.title") }),
            LoadError(h, { message: t("social.loadFailed") }),
            backLink,
          ),
      onSuccess: ({ value }) => {
        const record = value.items.find((item) => item.blendId === h.props.blendId);
        if (record === undefined) return gone;
        if (record.kind === "pending_received") {
          const consent = ConsentForm.validate(model.consent).fields.consent;
          const invalid = consent._tag === "Invalid";
          return h.section.class("social-page").children(
            PageHead(h, { title: t("blend.title") }),
            h.form
              .class("panel social-consent")
              .attrs({ novalidate: "", "aria-labelledby": "blend-consent-title" })
              .on("submit", BlendMessage.SubmittedConsent())
              .children(
                h.p.children(h.strong(t("blend.received", { name: record.inviter.displayName }))),
                ConsentExplanation(h, { id: "blend-consent-title" }),
                h.p.class("muted").children(expiryLabel(record.expiresAt)),
                h.label
                  .class("social-check")
                  .children(
                    h.input
                      .attrs({
                        id: consentId,
                        type: "checkbox",
                        "aria-invalid": String(invalid),
                        "aria-describedby": invalid ? consentErrorId : undefined,
                      })
                      .checked(consent.value)
                      .on("change", ({ checked }) => BlendMessage.ToggledConsent({ checked })),
                    h.span(t("blends.consentCheck")),
                  ),
                h.p
                  .class("field-error")
                  .attrs({ id: consentErrorId, "aria-live": "polite" })
                  .children(invalid ? consent.errors.join(" ") : ""),
                model.acceptFailed &&
                  h.p.class("error").attr("role", "alert").children(t("blend.acceptFailed")),
                h.div.class("social-actions").children(
                  h.button
                    .attr("type", "submit")
                    .class("btn btn-primary")
                    .disabled(model.accepting)
                    .children(model.accepting ? t("blend.accepting") : t("blend.accept")),
                  h.button
                    .attr("type", "button")
                    .class("btn btn-secondary")
                    .on("click", BlendMessage.ClickedDecline())
                    .children(t("blend.decline")),
                ),
              ),
          );
        }
        if (record.kind === "pending_sent") {
          return h.section.class("social-page").children(
            PageHead(h, { title: t("blend.title"), actions: revokeButton(t("blends.cancel")) }),
            revokeFailure,
            h.div.class("panel").children(
              h.p.attr("role", "status").children(t("blend.pending")),
              InvitationShare(h, {
                key: record.blendId,
                props: {
                  invitationId: record.blendId,
                  path: blendPath(record.blendId),
                  expiresAt: record.expiresAt,
                },
              }),
            ),
            revokeDialog,
          );
        }
        const result = AsyncResult.match(h.queries.result, {
          onInitial: () => SkeletonRows(h, 4),
          onFailure: () =>
            Option.match(AsyncResult.error(h.queries.result), {
              onNone: () => false,
              onSome: (failure) => roomFailureKind(failure) === "lostAccess",
            })
              ? h.div
                  .class("empty-state")
                  .attr("role", "alert")
                  .children(h.p(t("blend.gone")), backLink)
              : LoadError(h, { message: t("social.loadFailed") }),
          onSuccess: ({ value: blend }) =>
            blend.result.state === "insufficient_signal"
              ? h.p.class("panel").attr("role", "status").children(t("blend.insufficient"))
              : h.div.class("blend-result").children(
                  h.p
                    .class("blend-score")
                    .children(t("blend.score", { score: blend.result.scorePercent })),
                  TrackList(h, {
                    key: `blend-${record.blendId}`,
                    props: {
                      tracks: [...blend.tracks],
                      label: t("blend.selection"),
                      showAlbum: true,
                      listShortcuts: false,
                    },
                  }),
                ),
        });
        return h.section.class("social-page").children(
          PageHead(h, {
            title: t("blend.title"),
            meta: t("blend.withPeer", { name: record.peer.displayName }),
            actions: revokeButton(t("blends.revoke")),
          }),
          revokeFailure,
          result,
          revokeDialog,
        );
      },
    });
  },
}).pipe(
  Component.provide(
    Layer.mergeAll(
      MyTasteBlendsQuery.layer,
      TasteBlendResultQuery.layer,
      AcceptTasteBlend.layer,
      EndTasteBlend.layer,
    ),
  ),
);
