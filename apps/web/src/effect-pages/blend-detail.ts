import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component, Show } from "sigil/render";
import { Router } from "sigil/router";
import { blendsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { roomFailureKind } from "../lib/room-queue.ts";
import { blendPath } from "./blends.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { fetchFailure, sonarKeys } from "./queries.ts";
import { ConsentExplanation, expiryLabel, InvitationShare } from "./social-kit.ts";
import { MyTasteBlendsQuery, TasteBlendResultQuery } from "./social-queries.ts";
import { TrackList } from "./track-list.ts";

const t = createTranslator("fr");

const consentId = "blend-accept-consent";
const consentErrorId = "blend-accept-consent-error";

const styles = {
  check: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    fontSize: "sm",
    cursor: "pointer",
  }),
  score: css.class({
    margin: "0",
    fontSize: "lg",
    fontWeight: "semibold",
  }),
};

const BlendPageState = Schema.Struct({
  consent: Schema.Boolean,
  consentSubmitted: Schema.Boolean,
  accepting: Schema.Boolean,
  acceptFailed: Schema.Boolean,
  confirmRevoke: Schema.Boolean,
  revoking: Schema.Boolean,
  revokeFailed: Schema.Boolean,
});

const blendPageMachine = valueMachine({
  name: "blend-page",
  schema: BlendPageState,
  initial: {
    consent: false,
    consentSubmitted: false,
    accepting: false,
    acceptFailed: false,
    confirmRevoke: false,
    revoking: false,
    revokeFailed: false,
  },
  events: {
    ToggledConsent: { checked: Schema.Boolean },
    SubmittedConsentInvalid: {},
    StartedAccept: {},
    SucceededAccept: {},
    FailedAccept: {},
    ClickedRevoke: {},
    CancelledRevoke: {},
    StartedRevoke: {},
    SucceededRevoke: {},
    FailedRevoke: {},
  },
  on: {
    ToggledConsent: (state, { checked }) => ({ ...state, consent: checked }),
    SubmittedConsentInvalid: (state) => ({ ...state, consentSubmitted: true }),
    StartedAccept: (state) => ({
      ...state,
      consentSubmitted: true,
      accepting: true,
      acceptFailed: false,
    }),
    SucceededAccept: (state) => ({
      ...state,
      accepting: false,
      consent: false,
      consentSubmitted: false,
    }),
    FailedAccept: (state) => ({ ...state, accepting: false, acceptFailed: true }),
    ClickedRevoke: (state) => ({ ...state, confirmRevoke: true, revokeFailed: false }),
    CancelledRevoke: (state) => ({ ...state, confirmRevoke: false }),
    StartedRevoke: (state) => ({ ...state, revoking: true }),
    SucceededRevoke: (state) => ({ ...state, revoking: false, confirmRevoke: false }),
    FailedRevoke: (state) => ({
      ...state,
      revoking: false,
      confirmRevoke: false,
      revokeFailed: true,
    }),
  },
});

const ActiveBlendResult = component(
  (props: { readonly viewerId: string; readonly blendId: string }) =>
    Effect.gen(function* () {
      const result = yield* TasteBlendResultQuery.use(() => ({
        viewerId: props.viewerId,
        blendId: props.blendId,
      }));

      const backLink = () =>
        h.a(
          {
            class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
            href: blendsRoute.href(),
          },
          t("social.backToBlends"),
        );

      return () => {
        const current = result();
        return AsyncResult.match(current, {
          onInitial: () => SkeletonRows(4),
          onFailure: () => {
            const lost = Option.match(AsyncResult.error(current), {
              onNone: () => false,
              onSome: (failure) => roomFailureKind(failure) === "lostAccess",
            });
            return lost
              ? h.div(
                  { class: `empty-state ${ui.emptyState}`, role: "alert" },
                  h.p(t("blend.gone")),
                  backLink(),
                )
              : LoadError({ message: t("social.loadFailed") });
          },
          onSuccess: ({ value: blend }) =>
            blend.result.state === "insufficient_signal"
              ? h.p({ class: `panel ${ui.card}`, role: "status" }, t("blend.insufficient"))
              : h.div(
                  { class: `blend-result ${ui.section}` },
                  h.p(
                    { class: `blend-score ${styles.score}` },
                    t("blend.score", { score: blend.result.scorePercent }),
                  ),
                  TrackList({
                    tracks: [...blend.tracks],
                    label: t("blend.selection"),
                    showAlbum: true,
                    listShortcuts: false,
                  }),
                ),
        });
      };
    }),
);

const BlendSignedIn = component((props: { readonly blendId: string; readonly viewerId: string }) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const router = yield* Effect.serviceOption(Router);
    const run = yield* FiberSet.makeRuntime();
    const state = yield* useMachine(blendPageMachine);

    const blendsResult = yield* MyTasteBlendsQuery.use(() => ({ viewerId: props.viewerId }));

    const submitConsent = (): void => {
      const current = state.value();
      if (current.accepting) return;
      if (!current.consent) {
        state.send.SubmittedConsentInvalid();
        return;
      }
      state.send.StartedAccept();
      void run(
        fetchFailure(() => api.social.tasteBlends.accept(props.blendId)).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.SucceededAccept();
                yield* reactivity.invalidate([sonarKeys("blends")]);
              }),
            onFailure: () =>
              Effect.sync(() => {
                state.send.FailedAccept();
              }),
          }),
        ),
      );
    };

    const decline = (): void => {
      if (Option.isSome(router)) {
        void run(router.value.navigate(blendsRoute).pipe(Effect.ignore));
      }
    };

    const confirmRevoke = (): void => {
      if (state.value().revoking) return;
      state.send.StartedRevoke();
      void run(
        fetchFailure(() => api.social.tasteBlends.revoke(props.blendId)).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.SucceededRevoke();
                yield* reactivity.invalidate([sonarKeys("blends")]);
                if (Option.isSome(router)) {
                  yield* router.value.navigate(blendsRoute).pipe(Effect.ignore);
                }
              }),
            onFailure: () =>
              Effect.sync(() => {
                state.send.FailedRevoke();
              }),
          }),
        ),
      );
    };

    const backLink = () =>
      h.a(
        {
          class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
          href: blendsRoute.href(),
        },
        t("social.backToBlends"),
      );

    const goneView = () =>
      h.section(
        { class: `social-page ${ui.page}` },
        PageHead({ title: t("blend.goneTitle") }),
        h.div(
          { class: `empty-state ${ui.emptyState}`, role: "alert" },
          h.p(t("blend.gone")),
          backLink(),
        ),
      );

    const revokeButton = (label: string) =>
      h.button(
        {
          type: "button",
          class: `btn btn-danger ${ui.btn} ${ui.btnDanger}`,
          disabled: () => state.value().revoking,
          onClick: () => state.send.ClickedRevoke(),
        },
        label,
      );

    return () => {
      const currentBlends = blendsResult();
      const currentState = state.value();
      return AsyncResult.match(currentBlends, {
        onInitial: () =>
          h.section(
            { class: `social-page ${ui.page}`, "aria-busy": "true" },
            PageHead({ title: t("blend.title") }),
            SkeletonRows(3),
          ),
        onFailure: () =>
          h.section(
            { class: `social-page ${ui.page}` },
            PageHead({ title: t("blend.title") }),
            LoadError({ message: t("social.loadFailed") }),
            backLink(),
          ),
        onSuccess: ({ value }) => {
          const record = value.items.find((item) => item.blendId === props.blendId);
          if (record === undefined) return goneView();

          if (record.kind === "pending_received") {
            const invalid = currentState.consentSubmitted && !currentState.consent;
            return h.section(
              { class: `social-page ${ui.page}` },
              PageHead({ title: t("blend.title") }),
              h.form(
                {
                  class: `panel social-consent ${ui.card} ${ui.stack}`,
                  novalidate: true,
                  "aria-labelledby": "blend-consent-title",
                  onSubmit: (event) => {
                    event.preventDefault();
                    submitConsent();
                  },
                },
                h.p(h.strong(t("blend.received", { name: record.inviter.displayName }))),
                ConsentExplanation({ id: "blend-consent-title" }),
                h.p({ class: `muted ${ui.muted}` }, expiryLabel(record.expiresAt)),
                h.label(
                  { class: `social-check ${styles.check}` },
                  h.input({
                    id: consentId,
                    type: "checkbox",
                    "aria-invalid": invalid ? "true" : "false",
                    "aria-describedby": invalid ? consentErrorId : undefined,
                    checked: () => state.value().consent,
                    onChange: (event) =>
                      state.send.ToggledConsent({ checked: event.currentTarget.checked }),
                  }),
                  h.span(t("blends.consentCheck")),
                ),
                h.p(
                  { id: consentErrorId, class: `field-error ${ui.error}`, "aria-live": "polite" },
                  invalid ? t("blends.consentRequired") : "",
                ),
                currentState.acceptFailed
                  ? h.p({ class: `error ${ui.error}`, role: "alert" }, t("blend.acceptFailed"))
                  : null,
                h.div(
                  { class: `social-actions ${ui.row}` },
                  h.button(
                    {
                      type: "submit",
                      class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                      disabled: currentState.accepting,
                    },
                    currentState.accepting ? t("blend.accepting") : t("blend.accept"),
                  ),
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                      onClick: decline,
                    },
                    t("blend.decline"),
                  ),
                ),
              ),
            );
          }

          if (record.kind === "pending_sent") {
            return h.section(
              { class: `social-page ${ui.page}` },
              PageHead({ title: t("blend.title"), actions: revokeButton(t("blends.cancel")) }),
              currentState.revokeFailed
                ? h.p({ class: `error ${ui.error}`, role: "alert" }, t("blends.revokeFailed"))
                : null,
              h.div(
                { class: `panel ${ui.card} ${ui.stack}` },
                h.p({ role: "status" }, t("blend.pending")),
                InvitationShare({
                  invitationId: record.blendId,
                  path: blendPath(record.blendId),
                  expiresAt: record.expiresAt,
                }),
              ),
              Show({
                when: () => state.value().confirmRevoke,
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
          }

          return h.section(
            { class: `social-page ${ui.page}` },
            PageHead({
              title: t("blend.title"),
              meta: t("blend.withPeer", { name: record.peer.displayName }),
              actions: revokeButton(t("blends.revoke")),
            }),
            currentState.revokeFailed
              ? h.p({ class: `error ${ui.error}`, role: "alert" }, t("blends.revokeFailed"))
              : null,
            ActiveBlendResult({ viewerId: props.viewerId, blendId: props.blendId }),
            Show({
              when: () => state.value().confirmRevoke,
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
        },
      });
    };
  }),
);

export const BlendPage = component(
  (props: { readonly blendId: string; readonly viewerId: string | null }) =>
    props.viewerId === null
      ? h.section(
          { class: `social-page ${ui.page}` },
          PageHead({ title: t("blend.title") }),
          h.p({ class: `muted ${ui.muted}` }, t("social.signedOut")),
        )
      : BlendSignedIn({ blendId: props.blendId, viewerId: props.viewerId }),
);
