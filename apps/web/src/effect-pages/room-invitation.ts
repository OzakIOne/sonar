import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component } from "sigil/render";
import { Router } from "sigil/router";
import { roomRoute, roomsRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { roomFailureKind } from "../lib/room-queue.ts";
import { LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { fetchFailure, sonarKeys } from "./queries.ts";
import { invitationPath } from "./rooms.ts";
import { expiryLabel, InvitationShare } from "./social-kit.ts";
import { RoomInvitationQuery } from "./social-queries.ts";

const t = createTranslator("fr");

const InvitationState = Schema.Struct({
  accepting: Schema.Boolean,
  acceptFailed: Schema.Boolean,
  gone: Schema.Boolean,
});

const invitationMachine = valueMachine({
  name: "room-invitation",
  schema: InvitationState,
  initial: { accepting: false, acceptFailed: false, gone: false },
  events: {
    StartedAccept: {},
    SucceededAccept: {},
    FailedAccept: { lostAccess: Schema.Boolean },
  },
  on: {
    StartedAccept: (state) => ({ ...state, accepting: true, acceptFailed: false }),
    SucceededAccept: (state) => ({ ...state, accepting: false }),
    FailedAccept: (state, { lostAccess }) => ({
      ...state,
      accepting: false,
      acceptFailed: !lostAccess,
      gone: lostAccess,
    }),
  },
});

const RoomInvitationSignedIn = component(
  (props: { readonly invitationId: string; readonly viewerId: string }) =>
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity;
      const router = yield* Effect.serviceOption(Router);
      const run = yield* FiberSet.makeRuntime();
      const state = yield* useMachine(invitationMachine);

      const invitationResult = yield* RoomInvitationQuery.use(() => ({
        viewerId: props.viewerId,
        invitationId: props.invitationId,
      }));

      const accept = (): void => {
        const current = state.value();
        if (current.accepting || current.gone) return;
        state.send.StartedAccept();
        void run(
          fetchFailure(() => api.social.rooms.accept(props.invitationId)).pipe(
            Effect.matchEffect({
              onSuccess: (joined) =>
                Effect.gen(function* () {
                  state.send.SucceededAccept();
                  yield* reactivity.invalidate([sonarKeys("rooms")]);
                  if (Option.isSome(router)) {
                    yield* router.value
                      .navigate(roomRoute, {
                        params: { roomId: joined.roomId },
                        replace: true,
                      })
                      .pipe(Effect.ignore);
                  }
                }),
              onFailure: (failure) =>
                Effect.sync(() => {
                  state.send.FailedAccept({
                    lostAccess: roomFailureKind(failure) === "lostAccess",
                  });
                }),
            }),
          ),
        );
      };

      const decline = (): void => {
        if (Option.isSome(router)) {
          void run(router.value.navigate(roomsRoute).pipe(Effect.ignore));
        }
      };

      const backLink = () =>
        h.a(
          {
            class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
            href: roomsRoute.href(),
          },
          t("social.backToRooms"),
        );

      const goneView = () =>
        h.section(
          { class: `social-page ${ui.page}` },
          PageHead({ title: t("invitation.goneTitle") }),
          h.div(
            { class: `empty-state ${ui.emptyState}`, role: "alert" },
            h.p(t("invitation.gone")),
            backLink(),
          ),
        );

      return () => {
        const current = state.value();
        if (current.gone) return goneView();
        const inv = invitationResult();
        return AsyncResult.match(inv, {
          onInitial: () =>
            h.section(
              { class: `social-page ${ui.page}`, "aria-busy": "true" },
              PageHead({ title: t("invitation.title") }),
              SkeletonRows(2),
            ),
          onFailure: () => {
            const lost = Option.match(AsyncResult.error(inv), {
              onNone: () => false,
              onSome: (failure) => roomFailureKind(failure) === "lostAccess",
            });
            return lost
              ? goneView()
              : h.section(
                  { class: `social-page ${ui.page}` },
                  PageHead({ title: t("invitation.title") }),
                  LoadError({ message: t("social.loadFailed") }),
                  backLink(),
                );
          },
          onSuccess: ({ value }) =>
            value.inviter.id === props.viewerId
              ? h.section(
                  { class: `social-page ${ui.page}` },
                  PageHead({ title: t("invitation.ownTitle") }),
                  h.div(
                    { class: `panel ${ui.card} ${ui.stack}` },
                    h.p(t("invitation.own")),
                    InvitationShare({
                      invitationId: props.invitationId,
                      path: invitationPath(props.invitationId),
                      expiresAt: value.expiresAt,
                    }),
                  ),
                  backLink(),
                )
              : h.section(
                  { class: `social-page ${ui.page}` },
                  PageHead({ title: t("invitation.title") }),
                  h.div(
                    { class: `panel social-consent ${ui.card} ${ui.stack}` },
                    h.p(h.strong(t("invitation.from", { name: value.inviter.displayName }))),
                    h.p(t("invitation.audio", { name: value.inviter.displayName })),
                    h.p(t("invitation.privacy")),
                    h.p({ class: `muted ${ui.muted}` }, expiryLabel(value.expiresAt)),
                    current.acceptFailed
                      ? h.p(
                          { class: `error ${ui.error}`, role: "alert" },
                          t("invitation.acceptFailed"),
                        )
                      : null,
                    h.div(
                      { class: `social-actions ${ui.row}` },
                      h.button(
                        {
                          type: "button",
                          class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                          disabled: current.accepting,
                          onClick: accept,
                        },
                        current.accepting ? t("invitation.accepting") : t("invitation.accept"),
                      ),
                      h.button(
                        {
                          type: "button",
                          class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                          onClick: decline,
                        },
                        t("invitation.decline"),
                      ),
                    ),
                  ),
                ),
        });
      };
    }),
);

export const RoomInvitationPage = component(
  (props: { readonly invitationId: string; readonly viewerId: string | null }) =>
    props.viewerId === null
      ? h.section(
          { class: `social-page ${ui.page}` },
          PageHead({ title: t("invitation.title") }),
          h.p({ class: `muted ${ui.muted}` }, t("social.signedOut")),
        )
      : RoomInvitationSignedIn({ invitationId: props.invitationId, viewerId: props.viewerId }),
);
