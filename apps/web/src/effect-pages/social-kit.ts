import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { ShowToast } from "../lib/toast.ts";

const t = createTranslator("fr");

const expiryFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });

export const expiryLabel = (expiresAt: string): string =>
  t("social.expiresAt", { date: expiryFormat.format(new Date(expiresAt)) });

export const ConsentExplanation = <Msg>(h: Html.H<Msg>, options: { readonly id: string }) =>
  h.div
    .class("social-consent-text")
    .children(
      h.h3.attr("id", options.id).children(t("blends.consentTitle")),
      h.p(t("blends.consentBody")),
    );

const InvitationShareMessage = UiSchema.TaggedEnum({
  ClickedCopy: {},
  CompletedCopy: { copied: Schema.Boolean },
});

const CopyInvitationLink = Command.make(
  "social/CopyInvitationLink",
  { args: { path: Schema.String } },
  ({ path }) => {
    const origin = typeof window === "undefined" ? "" : window.location.origin;
    return Effect.tryPromise(() => navigator.clipboard.writeText(`${origin}${path}`)).pipe(
      Effect.match({
        onSuccess: () => InvitationShareMessage.CompletedCopy({ copied: true }),
        onFailure: () => InvitationShareMessage.CompletedCopy({ copied: false }),
      }),
    );
  },
);

export const InvitationShare = Html.component({
  name: "InvitationShare",
  props: Schema.Struct({
    invitationId: Schema.String,
    path: Schema.String,
    expiresAt: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({}),
  message: InvitationShareMessage,
  restore: false,
}).make({
  init: () => ({}),
  update: {
    ClickedCopy: ($) => $.run(CopyInvitationLink.make({ path: $.props.path })),
    CompletedCopy: ($, { copied }) =>
      $.run(
        ShowToast.make({
          message: t(copied ? "social.copied" : "social.copyFailed"),
          tone: copied ? "success" : "danger",
        }),
      ),
  },
  view: (h) =>
    h.div
      .class("invitation-share")
      .children(
        h.dl
          .class("invitation-share-fields")
          .children(
            h.dt(t("social.invitationId")),
            h.dd.children(h.code.class("invitation-share-id").children(h.props.invitationId)),
            h.dt(t("social.shareLink")),
            h.dd.children(h.a.class("link").attr("href", h.props.path).children(h.props.path)),
          ),
        h.props.expiresAt !== null && h.p.class("muted").children(expiryLabel(h.props.expiresAt)),
        h.button
          .attr("type", "button")
          .class("btn btn-secondary btn-sm")
          .on("click", InvitationShareMessage.ClickedCopy())
          .children(t("social.copyLink")),
      ),
});
