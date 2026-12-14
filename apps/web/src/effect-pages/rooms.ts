import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component, Show } from "sigil/render";
import { Router } from "sigil/router";
import { roomInvitationRoute, roomRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { fetchFailure, sonarKeys } from "./queries.ts";
import { RoomCreated } from "./schemas.ts";
import { expiryLabel, InvitationShare } from "./social-kit.ts";
import { MyRoomsQuery } from "./social-queries.ts";

const t = createTranslator("fr");

const recipientId = "room-recipient";
const recipientErrorId = "room-recipient-error";
const joinId = "room-join";
const joinErrorId = "room-join-error";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const styles = {
  columns: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))",
    gap: "5",
    alignItems: "start",
  }),
  forms: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "4",
  }),
  inlineForm: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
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

export const invitationIdFrom = (text: string): string => {
  const trimmed = text.trim().replace(/\/+$/, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1).toLowerCase();
};

export const invitationPath = (invitationId: string): string =>
  roomInvitationRoute.href({ params: { invitationId } });

const validateUsername = (value: string): string | null => {
  const trimmed = value.trim();
  if (trimmed.length === 0) return t("social.usernameRequired");
  if (trimmed.length > 64) return t("social.usernameTooLong");
  return null;
};

const validateJoin = (value: string): string | null => {
  const id = invitationIdFrom(value);
  return uuidPattern.test(id) ? null : t("rooms.joinInvalid");
};

const RoomsState = Schema.Struct({
  recipient: Schema.String,
  recipientSubmitted: Schema.Boolean,
  join: Schema.String,
  joinSubmitted: Schema.Boolean,
  creating: Schema.Boolean,
  createFailed: Schema.Boolean,
  created: Schema.NullOr(RoomCreated),
});

const roomsMachine = valueMachine({
  name: "rooms-page",
  schema: RoomsState,
  initial: {
    recipient: "",
    recipientSubmitted: false,
    join: "",
    joinSubmitted: false,
    creating: false,
    createFailed: false,
    created: null,
  },
  events: {
    UpdatedRecipient: { value: Schema.String },
    SubmittedCreateInvalid: {},
    StartedCreate: {},
    SucceededCreate: { created: RoomCreated },
    FailedCreate: {},
    UpdatedJoin: { value: Schema.String },
    SubmittedJoinInvalid: {},
    ResetJoin: {},
  },
  on: {
    UpdatedRecipient: (state, { value }) => ({
      ...state,
      recipient: value,
      createFailed: false,
    }),
    SubmittedCreateInvalid: (state) => ({ ...state, recipientSubmitted: true }),
    StartedCreate: (state) => ({
      ...state,
      recipientSubmitted: true,
      creating: true,
      createFailed: false,
      created: null,
    }),
    SucceededCreate: (state, { created }) => ({
      ...state,
      creating: false,
      created,
      recipient: "",
      recipientSubmitted: false,
    }),
    FailedCreate: (state) => ({ ...state, creating: false, createFailed: true }),
    UpdatedJoin: (state, { value }) => ({ ...state, join: value }),
    SubmittedJoinInvalid: (state) => ({ ...state, joinSubmitted: true }),
    ResetJoin: (state) => ({ ...state, join: "", joinSubmitted: false }),
  },
});

const RoomsSignedIn = component((props: { readonly viewerId: string }) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const router = yield* Effect.serviceOption(Router);
    const run = yield* FiberSet.makeRuntime();
    const state = yield* useMachine(roomsMachine);

    const roomsResult = yield* MyRoomsQuery.use(() => ({ viewerId: props.viewerId }));

    const submitCreate = (): void => {
      const current = state.value();
      if (current.creating) return;
      if (validateUsername(current.recipient) !== null) {
        state.send.SubmittedCreateInvalid();
        return;
      }
      const recipientUsername = current.recipient.trim();
      state.send.StartedCreate();
      void run(
        fetchFailure(() => api.social.rooms.create({ recipientUsername })).pipe(
          Effect.matchEffect({
            onSuccess: (created) =>
              Effect.gen(function* () {
                state.send.SucceededCreate({ created });
                yield* reactivity.invalidate([sonarKeys("rooms")]);
              }),
            onFailure: () =>
              Effect.sync(() => {
                state.send.FailedCreate();
              }),
          }),
        ),
      );
    };

    const submitJoin = (): void => {
      const current = state.value();
      if (validateJoin(current.join) !== null) {
        state.send.SubmittedJoinInvalid();
        return;
      }
      const invitationId = invitationIdFrom(current.join);
      state.send.ResetJoin();
      if (Option.isSome(router)) {
        void run(
          router.value
            .navigate(roomInvitationRoute, { params: { invitationId } })
            .pipe(Effect.ignore),
        );
      }
    };

    const recipientError = () =>
      state.value().recipientSubmitted ? validateUsername(state.value().recipient) : null;
    const joinError = () => (state.value().joinSubmitted ? validateJoin(state.value().join) : null);

    const createForm = h.form(
      {
        class: `panel social-form ${ui.card} ${ui.stack}`,
        novalidate: true,
        "aria-labelledby": "rooms-create-title",
        onSubmit: (event) => {
          event.preventDefault();
          submitCreate();
        },
      },
      h.h2({ id: "rooms-create-title", class: ui.sectionTitle }, t("rooms.createTitle")),
      h.p({ class: `muted ${ui.muted}` }, t("rooms.createHint")),
      h.label({ for: recipientId, class: ui.label }, t("social.usernameLabel")),
      h.div(
        { class: `inline-form ${styles.inlineForm}` },
        h.el("input", {
          id: recipientId,
          class: `input ${ui.input}`,
          autocomplete: "off",
          autocapitalize: "none",
          spellcheck: false,
          "aria-invalid": () => (recipientError() !== null ? "true" : "false"),
          "aria-describedby": () => (recipientError() !== null ? recipientErrorId : undefined),
          value: () => state.value().recipient,
          onInput: (event: Event & { readonly currentTarget: HTMLInputElement }) =>
            state.send.UpdatedRecipient({ value: event.currentTarget.value }),
        }),
        h.button(
          {
            type: "submit",
            class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
            disabled: () => state.value().creating,
          },
          () => (state.value().creating ? t("rooms.creating") : t("rooms.createSubmit")),
        ),
      ),
      h.p(
        { id: recipientErrorId, class: `field-error ${ui.error}`, "aria-live": "polite" },
        () => recipientError() ?? "",
      ),
      Show({
        when: () => state.value().createFailed,
        children: h.p({ class: `error ${ui.error}`, role: "alert" }, t("rooms.createFailed")),
      }),
      Show({
        when: () => state.value().created,
        children: (created) =>
          h.div(
            { class: `social-created ${ui.stack}`, role: "status" },
            h.p(t("rooms.created")),
            InvitationShare({
              invitationId: created().invitationId,
              path: invitationPath(created().invitationId),
              expiresAt: created().expiresAt,
            }),
            h.a(
              {
                class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                href: roomRoute.href({ params: { roomId: created().roomId } }),
              },
              t("rooms.openCreated"),
            ),
          ),
      }),
    );

    const joinForm = h.form(
      {
        class: `panel social-form ${ui.card} ${ui.stack}`,
        novalidate: true,
        "aria-labelledby": "rooms-join-title",
        onSubmit: (event) => {
          event.preventDefault();
          submitJoin();
        },
      },
      h.h2({ id: "rooms-join-title", class: ui.sectionTitle }, t("rooms.joinTitle")),
      h.label({ for: joinId, class: ui.label }, t("rooms.joinLabel")),
      h.div(
        { class: `inline-form ${styles.inlineForm}` },
        h.el("input", {
          id: joinId,
          class: `input ${ui.input}`,
          autocomplete: "off",
          spellcheck: false,
          "aria-invalid": () => (joinError() !== null ? "true" : "false"),
          "aria-describedby": () => (joinError() !== null ? joinErrorId : undefined),
          value: () => state.value().join,
          onInput: (event: Event & { readonly currentTarget: HTMLInputElement }) =>
            state.send.UpdatedJoin({ value: event.currentTarget.value }),
        }),
        h.button(
          { type: "submit", class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}` },
          t("rooms.joinSubmit"),
        ),
      ),
      h.p(
        { id: joinErrorId, class: `field-error ${ui.error}`, "aria-live": "polite" },
        () => joinError() ?? "",
      ),
    );

    const listsView = () =>
      AsyncResult.match(roomsResult(), {
        onInitial: () => SkeletonRows(3),
        onFailure: () => LoadError({ message: t("social.loadFailed") }),
        onSuccess: ({ value }) => {
          const hosted = value.items.flatMap((item) => (item.kind === "hosted" ? [item] : []));
          const guest = value.items.flatMap((item) => (item.kind === "guest" ? [item] : []));
          const pending = value.items.flatMap((item) =>
            item.kind === "pending_invitation" ? [item] : [],
          );
          if (value.items.length === 0) {
            return EmptyState({ title: t("rooms.emptyTitle"), text: t("rooms.emptyBody") });
          }
          const roomHref = (roomId: string) => roomRoute.href({ params: { roomId } });
          return h.div(
            { class: `social-lists ${ui.section}` },
            pending.length > 0
              ? h.section(
                  { class: ui.section, "aria-labelledby": "rooms-pending" },
                  h.h2({ id: "rooms-pending", class: ui.sectionTitle }, t("rooms.pendingTitle")),
                  h.ul(
                    { class: `social-list ${ui.list}` },
                    ...pending.map((item) =>
                      h.li(
                        { class: `social-row ${styles.row}` },
                        h.div(
                          h.strong(t("rooms.pendingItem", { name: item.inviter.displayName })),
                          h.p({ class: `muted ${ui.muted}` }, expiryLabel(item.expiresAt)),
                        ),
                        h.a(
                          {
                            class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                            href: invitationPath(item.invitationId),
                          },
                          t("rooms.review"),
                        ),
                      ),
                    ),
                  ),
                )
              : null,
            hosted.length > 0
              ? h.section(
                  { class: ui.section, "aria-labelledby": "rooms-hosted" },
                  h.h2({ id: "rooms-hosted", class: ui.sectionTitle }, t("rooms.hostedTitle")),
                  h.ul(
                    { class: `social-list ${ui.list}` },
                    ...hosted.map((item) =>
                      h.li(
                        { class: `social-row ${styles.row}` },
                        h.div(
                          h.strong(t("rooms.hostedItem")),
                          h.p(
                            { class: `muted ${ui.muted}` },
                            t(
                              item.invitationId === null
                                ? "rooms.hostedAlone"
                                : "rooms.hostedPending",
                            ),
                          ),
                        ),
                        h.a(
                          {
                            class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                            href: roomHref(item.roomId),
                          },
                          t("rooms.open"),
                        ),
                      ),
                    ),
                  ),
                )
              : null,
            guest.length > 0
              ? h.section(
                  { class: ui.section, "aria-labelledby": "rooms-guest" },
                  h.h2({ id: "rooms-guest", class: ui.sectionTitle }, t("rooms.guestTitle")),
                  h.ul(
                    { class: `social-list ${ui.list}` },
                    ...guest.map((item) =>
                      h.li(
                        { class: `social-row ${styles.row}` },
                        h.strong(t("rooms.guestItem")),
                        h.a(
                          {
                            class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                            href: roomHref(item.roomId),
                          },
                          t("rooms.open"),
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
      { class: `social-columns ${styles.columns}` },
      h.div({ class: `social-forms ${styles.forms}` }, createForm, joinForm),
      listsView,
    );
  }),
);

export const RoomsPage = component((props: { readonly viewerId: string | null }) =>
  h.section(
    { class: `social-page ${ui.page}` },
    PageHead({ title: t("rooms.title"), meta: t("rooms.subtitle") }),
    props.viewerId === null
      ? h.p({ class: `muted ${ui.muted}` }, t("social.signedOut"))
      : RoomsSignedIn({ viewerId: props.viewerId }),
  ),
);
