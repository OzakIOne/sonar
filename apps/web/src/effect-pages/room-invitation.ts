import { Command, Component, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { roomFailureKind } from "../lib/room-queue.ts";
import { LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { fetchFailure } from "./queries.ts";
import { invitationPath } from "./rooms.ts";
import { expiryLabel, InvitationShare } from "./social-kit.ts";
import { RoomInvitationQuery, roomsTag } from "./social-queries.ts";

const t = createTranslator("fr");

export const RoomInvitationMessage = UiSchema.TaggedEnum({
  ClickedAccept: {},
  SucceededAcceptRoomInvitation: { roomId: Schema.String },
  FailedAcceptRoomInvitation: { lostAccess: Schema.Boolean },
  ClickedDecline: {},
});

export class AcceptRoomInvitation extends Command.Service<AcceptRoomInvitation>()(
  "rooms/AcceptRoomInvitation",
  {
    args: { invitationId: Schema.String },
    success: RoomInvitationMessage,
    mode: "switch",
    invalidates: () => [roomsTag],
  },
) {
  static readonly layer = this.toLayer(({ invitationId }) =>
    fetchFailure(() => api.social.rooms.accept(invitationId)).pipe(
      Effect.match({
        onSuccess: (joined) =>
          RoomInvitationMessage.SucceededAcceptRoomInvitation({ roomId: joined.roomId }),
        onFailure: (failure) =>
          RoomInvitationMessage.FailedAcceptRoomInvitation({
            lostAccess: roomFailureKind(failure) === "lostAccess",
          }),
      }),
    ),
  );
}

const roomsRoute = AppRoute.Rooms();

export const RoomInvitationPage = Html.component({
  name: "RoomInvitationPage",
  props: Schema.Struct({ invitationId: Schema.String, viewerId: Schema.NullOr(Schema.String) }),
  model: Schema.Struct({
    accepting: Schema.Boolean,
    acceptFailed: Schema.Boolean,
    gone: Schema.Boolean,
  }),
  message: RoomInvitationMessage,
  restore: (model) => ({ ...model, accepting: false, acceptFailed: false }),
  queries: {
    invitation: {
      query: RoomInvitationQuery,
      args: ({ props }) =>
        props.viewerId === null
          ? undefined
          : { viewerId: props.viewerId, invitationId: props.invitationId },
    },
  },
})
  .make({
    init: () => ({ accepting: false, acceptFailed: false, gone: false }),
    update: {
      ClickedAccept: ($) =>
        $.model.accepting || $.model.gone
          ? $.model
          : $.evolve({ accepting: true, acceptFailed: false }).run(
              AcceptRoomInvitation.make({ invitationId: $.props.invitationId }),
            ),
      SucceededAcceptRoomInvitation: ($, { roomId }) =>
        $.evolve({ accepting: false }).run(
          Router.replace(AppRoute, AppRoute.Room({ params: { roomId } })).pipe(Command.asNoop),
        ),
      FailedAcceptRoomInvitation: ($, { lostAccess }) =>
        $.evolve({ accepting: false, acceptFailed: !lostAccess, gone: lostAccess }),
      ClickedDecline: ($) => $.run(Router.push(AppRoute, roomsRoute).pipe(Command.asNoop)),
    },
    view: (h, model) => {
      const backLink = h.a
        .class("btn btn-secondary")
        .attr("href", AppRoute.printPath(roomsRoute))
        .children(t("social.backToRooms"));
      const gone = h.section
        .class("social-page")
        .children(
          PageHead(h, { title: t("invitation.goneTitle") }),
          h.div
            .class("empty-state")
            .attr("role", "alert")
            .children(h.p(t("invitation.gone")), backLink),
        );
      if (h.props.viewerId === null) {
        return h.section
          .class("social-page")
          .children(
            PageHead(h, { title: t("invitation.title") }),
            h.p.class("muted").children(t("social.signedOut")),
          );
      }
      if (model.gone) return gone;
      const viewerId = h.props.viewerId;
      return AsyncResult.match(h.queries.invitation, {
        onInitial: () =>
          h.section
            .class("social-page")
            .attr("aria-busy", "true")
            .children(PageHead(h, { title: t("invitation.title") }), SkeletonRows(h, 2)),
        onFailure: () =>
          Option.match(AsyncResult.error(h.queries.invitation), {
            onNone: () => false,
            onSome: (failure) => roomFailureKind(failure) === "lostAccess",
          })
            ? gone
            : h.section
                .class("social-page")
                .children(
                  PageHead(h, { title: t("invitation.title") }),
                  LoadError(h, { message: t("social.loadFailed") }),
                  backLink,
                ),
        onSuccess: ({ value }) =>
          value.inviter.id === viewerId
            ? h.section
                .class("social-page")
                .children(
                  PageHead(h, { title: t("invitation.ownTitle") }),
                  h.div.class("panel").children(
                    h.p(t("invitation.own")),
                    InvitationShare(h, {
                      key: h.props.invitationId,
                      props: {
                        invitationId: h.props.invitationId,
                        path: invitationPath(h.props.invitationId),
                        expiresAt: value.expiresAt,
                      },
                    }),
                  ),
                  backLink,
                )
            : h.section.class("social-page").children(
                PageHead(h, { title: t("invitation.title") }),
                h.div.class("panel social-consent").children(
                  h.p.children(h.strong(t("invitation.from", { name: value.inviter.displayName }))),
                  h.p(t("invitation.audio", { name: value.inviter.displayName })),
                  h.p(t("invitation.privacy")),
                  h.p.class("muted").children(expiryLabel(value.expiresAt)),
                  model.acceptFailed &&
                    h.p.class("error").attr("role", "alert").children(t("invitation.acceptFailed")),
                  h.div.class("social-actions").children(
                    h.button
                      .attr("type", "button")
                      .class("btn btn-primary")
                      .disabled(model.accepting)
                      .on("click", RoomInvitationMessage.ClickedAccept())
                      .children(
                        model.accepting ? t("invitation.accepting") : t("invitation.accept"),
                      ),
                    h.button
                      .attr("type", "button")
                      .class("btn btn-secondary")
                      .on("click", RoomInvitationMessage.ClickedDecline())
                      .children(t("invitation.decline")),
                  ),
                ),
              ),
      });
    },
  })
  .pipe(Component.provide(Layer.mergeAll(RoomInvitationQuery.layer, AcceptRoomInvitation.layer)));
