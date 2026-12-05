import { Command, Component, Router, UiSchema, Validation } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { fetchFailure } from "./queries.ts";
import { RoomCreated } from "./schemas.ts";
import { expiryLabel, InvitationShare } from "./social-kit.ts";
import { MyRoomsQuery, roomsTag } from "./social-queries.ts";

const t = createTranslator("fr");

const recipientId = "room-recipient";
const recipientErrorId = "room-recipient-error";
const joinId = "room-join";
const joinErrorId = "room-join-error";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const invitationIdFrom = (text: string): string => {
  const trimmed = text.trim().replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1).toLowerCase();
};

export const invitationPath = (invitationId: string): string =>
  AppRoute.printPath(AppRoute.RoomInvitation({ params: { invitationId } }));

const RecipientForm = Validation.make({
  username: {
    required: t("social.usernameRequired"),
    rules: [Validation.Rule.maxLength(64, t("social.usernameTooLong"))],
  },
});

const JoinForm = Validation.make({
  invitationId: {
    required: t("rooms.joinInvalid"),
    rules: [[(value) => uuidPattern.test(invitationIdFrom(value)), t("rooms.joinInvalid")]],
  },
});

export const RoomsMessage = UiSchema.TaggedEnum({
  UpdatedRecipient: { value: Schema.String },
  SubmittedCreate: {},
  SucceededCreateRoom: { created: RoomCreated },
  FailedCreateRoom: {},
  UpdatedJoin: { value: Schema.String },
  SubmittedJoin: {},
});

export class CreateRoom extends Command.Service<CreateRoom>()("rooms/CreateRoom", {
  args: { recipientUsername: Schema.String },
  success: RoomsMessage,
  mode: "queue",
  invalidates: () => [roomsTag],
}) {
  static readonly layer = this.toLayer(({ recipientUsername }) =>
    fetchFailure(() => api.social.rooms.create({ recipientUsername })).pipe(
      Effect.match({
        onSuccess: (created) => RoomsMessage.SucceededCreateRoom({ created }),
        onFailure: () => RoomsMessage.FailedCreateRoom(),
      }),
    ),
  );
}

const RoomsModel = Schema.Struct({
  recipient: RecipientForm.State,
  join: JoinForm.State,
  creating: Schema.Boolean,
  createFailed: Schema.Boolean,
  created: Schema.NullOr(RoomCreated),
});

const emptyRecipient = RecipientForm.init({ username: "" });
const emptyJoin = JoinForm.init({ invitationId: "" });

const RoomsPageDef = Html.component({
  name: "RoomsPage",
  props: Schema.Struct({ viewerId: Schema.NullOr(Schema.String) }),
  model: RoomsModel,
  message: RoomsMessage,
  restore: (model) => ({ ...model, creating: false, created: null }),
  queries: {
    rooms: {
      query: MyRoomsQuery,
      args: ({ props }) => (props.viewerId === null ? undefined : { viewerId: props.viewerId }),
    },
  },
});

const fieldError = <Msg>(
  h: Html.H<Msg>,
  options: { readonly id: string; readonly errors: ReadonlyArray<string> },
) =>
  h.p
    .class("field-error")
    .attrs({ id: options.id, "aria-live": "polite" })
    .children(options.errors.join(" "));

export const RoomsPage = RoomsPageDef.make({
  init: () => ({
    recipient: emptyRecipient,
    join: emptyJoin,
    creating: false,
    createFailed: false,
    created: null,
  }),
  update: {
    UpdatedRecipient: ($, { value }) =>
      $.evolve({
        recipient: RecipientForm.change($.model.recipient, "username", value),
        createFailed: false,
      }),
    SubmittedCreate: ($) => {
      if ($.model.creating) return $.model;
      const recipient = RecipientForm.submit($.model.recipient);
      const values = RecipientForm.validate(recipient).value;
      if (Option.isNone(values)) return $.evolve({ recipient });
      return $.evolve({ recipient, creating: true, createFailed: false, created: null }).run(
        CreateRoom.make({ recipientUsername: values.value.username.trim() }),
      );
    },
    SucceededCreateRoom: ($, { created }) =>
      $.evolve({ creating: false, created, recipient: emptyRecipient }),
    FailedCreateRoom: ($) => $.evolve({ creating: false, createFailed: true }),
    UpdatedJoin: ($, { value }) =>
      $.evolve({ join: JoinForm.change($.model.join, "invitationId", value) }),
    SubmittedJoin: ($) => {
      const join = JoinForm.submit($.model.join);
      const values = JoinForm.validate(join).value;
      if (Option.isNone(values)) return $.evolve({ join });
      const invitationId = invitationIdFrom(values.value.invitationId);
      return $.evolve({ join: emptyJoin }).run(
        Router.push(AppRoute, AppRoute.RoomInvitation({ params: { invitationId } })).pipe(
          Command.asNoop,
        ),
      );
    },
  },
  view: (h, model) => {
    const recipientField = RecipientForm.validate(model.recipient).fields.username;
    const recipientInvalid = recipientField._tag === "Invalid";
    const joinField = JoinForm.validate(model.join).fields.invitationId;
    const joinInvalid = joinField._tag === "Invalid";

    const createForm = h.form
      .class("panel social-form")
      .attrs({ novalidate: "", "aria-labelledby": "rooms-create-title" })
      .on("submit", RoomsMessage.SubmittedCreate())
      .children(
        h.h2.attr("id", "rooms-create-title").children(t("rooms.createTitle")),
        h.p.class("muted").children(t("rooms.createHint")),
        h.label.attr("for", recipientId).children(t("social.usernameLabel")),
        h.div.class("inline-form").children(
          h.input
            .class("input")
            .attrs({
              id: recipientId,
              autocomplete: "off",
              autocapitalize: "none",
              spellcheck: "false",
              "aria-invalid": String(recipientInvalid),
              "aria-describedby": recipientInvalid ? recipientErrorId : undefined,
            })
            .value(recipientField.value)
            .on("input", ({ value }) => RoomsMessage.UpdatedRecipient({ value })),
          h.button
            .attr("type", "submit")
            .class("btn btn-primary")
            .disabled(model.creating)
            .children(model.creating ? t("rooms.creating") : t("rooms.createSubmit")),
        ),
        fieldError(h, {
          id: recipientErrorId,
          errors: recipientInvalid ? recipientField.errors : [],
        }),
        model.createFailed &&
          h.p.class("error").attr("role", "alert").children(t("rooms.createFailed")),
        model.created !== null &&
          h.div
            .class("social-created")
            .attr("role", "status")
            .children(
              h.p(t("rooms.created")),
              InvitationShare(h, {
                key: model.created.invitationId,
                props: {
                  invitationId: model.created.invitationId,
                  path: invitationPath(model.created.invitationId),
                  expiresAt: model.created.expiresAt,
                },
              }),
              h.a
                .class("btn btn-primary btn-sm")
                .attr(
                  "href",
                  AppRoute.printPath(
                    AppRoute.Room({ params: { roomId: model.created.roomId } }),
                  ),
                )
                .children(t("rooms.openCreated")),
            ),
      );

    const joinForm = h.form
      .class("panel social-form")
      .attrs({ novalidate: "", "aria-labelledby": "rooms-join-title" })
      .on("submit", RoomsMessage.SubmittedJoin())
      .children(
        h.h2.attr("id", "rooms-join-title").children(t("rooms.joinTitle")),
        h.label.attr("for", joinId).children(t("rooms.joinLabel")),
        h.div.class("inline-form").children(
          h.input
            .class("input")
            .attrs({
              id: joinId,
              autocomplete: "off",
              spellcheck: "false",
              "aria-invalid": String(joinInvalid),
              "aria-describedby": joinInvalid ? joinErrorId : undefined,
            })
            .value(joinField.value)
            .on("input", ({ value }) => RoomsMessage.UpdatedJoin({ value })),
          h.button
            .attr("type", "submit")
            .class("btn btn-secondary")
            .children(t("rooms.joinSubmit")),
        ),
        fieldError(h, { id: joinErrorId, errors: joinInvalid ? joinField.errors : [] }),
      );

    const lists = AsyncResult.match(h.queries.rooms, {
      onInitial: () => SkeletonRows(h, 3),
      onFailure: () => LoadError(h, { message: t("social.loadFailed") }),
      onSuccess: ({ value }) => {
        const hosted = value.items.flatMap((item) => (item.kind === "hosted" ? [item] : []));
        const guest = value.items.flatMap((item) => (item.kind === "guest" ? [item] : []));
        const pending = value.items.flatMap((item) =>
          item.kind === "pending_invitation" ? [item] : [],
        );
        if (value.items.length === 0) {
          return EmptyState(h, { title: t("rooms.emptyTitle"), text: t("rooms.emptyBody") });
        }
        const roomHref = (roomId: string) =>
          AppRoute.printPath(AppRoute.Room({ params: { roomId } }));
        return h.div.class("social-lists").children(
          pending.length > 0 &&
            h.section.attr("aria-labelledby", "rooms-pending").children(
              h.h2.attr("id", "rooms-pending").children(t("rooms.pendingTitle")),
              h.ul.class("social-list").children(
                pending.map((item) =>
                  h.li
                    .key(item.invitationId)
                    .class("social-row")
                    .children(
                      h.div.children(
                        h.strong(t("rooms.pendingItem", { name: item.inviter.displayName })),
                        h.p.class("muted").children(expiryLabel(item.expiresAt)),
                      ),
                      h.a
                        .class("btn btn-primary btn-sm")
                        .attr("href", invitationPath(item.invitationId))
                        .children(t("rooms.review")),
                    ),
                ),
              ),
            ),
          hosted.length > 0 &&
            h.section.attr("aria-labelledby", "rooms-hosted").children(
              h.h2.attr("id", "rooms-hosted").children(t("rooms.hostedTitle")),
              h.ul.class("social-list").children(
                hosted.map((item) =>
                  h.li
                    .key(item.roomId)
                    .class("social-row")
                    .children(
                      h.div.children(
                        h.strong(t("rooms.hostedItem")),
                        h.p
                          .class("muted")
                          .children(
                            t(
                              item.invitationId === null
                                ? "rooms.hostedAlone"
                                : "rooms.hostedPending",
                            ),
                          ),
                      ),
                      h.a
                        .class("btn btn-secondary btn-sm")
                        .attr("href", roomHref(item.roomId))
                        .children(t("rooms.open")),
                    ),
                ),
              ),
            ),
          guest.length > 0 &&
            h.section.attr("aria-labelledby", "rooms-guest").children(
              h.h2.attr("id", "rooms-guest").children(t("rooms.guestTitle")),
              h.ul.class("social-list").children(
                guest.map((item) =>
                  h.li
                    .key(item.roomId)
                    .class("social-row")
                    .children(
                      h.strong(t("rooms.guestItem")),
                      h.a
                        .class("btn btn-secondary btn-sm")
                        .attr("href", roomHref(item.roomId))
                        .children(t("rooms.open")),
                    ),
                ),
              ),
            ),
        );
      },
    });

    return h.section
      .class("social-page")
      .children(
        PageHead(h, { title: t("rooms.title"), meta: t("rooms.subtitle") }),
        h.props.viewerId === null
          ? h.p.class("muted").children(t("social.signedOut"))
          : h.div.class("social-columns").children(
              h.div.class("social-forms").children(createForm, joinForm),
              lists,
            ),
      );
  },
}).pipe(Component.provide(Layer.mergeAll(MyRoomsQuery.layer, CreateRoom.layer)));
