import { Effect, FiberSet, Redacted, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { For, Show, component } from "sigil/render";
import { computed, onCleanup, watch } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, SkeletonRows, UnavailableNotice, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, isEndpointUnavailable, sonarKeys } from "./queries.ts";
import {
  copyTokenMachine,
  grantActionsMachine,
  grantFormMachine,
  peerActionsMachine,
  peerFormMachine,
} from "./settings-federation-machines.ts";
import { Federation, FederationPeer } from "./schemas.ts";
import { intlLocale, t } from "../lib/locale.ts";

type FederationValue = typeof Federation.Type;
type FederationPeerValue = typeof FederationPeer.Type;

const titleId = "federation-title";
const peersTitleId = "federation-peers-title";
const grantsTitleId = "federation-grants-title";
const peerNameId = "federation-peer-name";
const peerUrlId = "federation-peer-url";
const peerTokenId = "federation-peer-token";
const grantNameId = "federation-grant-name";
const POLL_INTERVAL_MS = 2_000;

const dateFormat = new Intl.DateTimeFormat(intlLocale(), {
  dateStyle: "medium",
  timeStyle: "short",
});

const formatDate = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormat.format(date);
};

const styles = {
  section: css.class({ display: "flex", flexDirection: "column", gap: "3" }),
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
  mono: css.class({ fontFamily: "mono", fontSize: "xs", overflowWrap: "anywhere" }),
  meta: css.class({ color: "fgMuted", fontSize: "xs", overflowWrap: "anywhere" }),
  status: css.class({ alignSelf: "flex-start" }),
  actions: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
  form: css.class({ display: "flex", flexDirection: "column", gap: "3", paddingTop: "2" }),
  field: css.class({ display: "flex", flexDirection: "column", gap: "1.5" }),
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
  secret: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
  token: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    overflowWrap: "anywhere",
    flex: "1 1 160px",
  }),
};

export const FederationQuery = Query.make({
  name: "sonar/Federation",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.federation.get()).pipe(Effect.flatMap(decodeInto(Federation))),
  keys: () => [sonarKeys("federation")],
  staleTime: 0,
});

const peerErrorText = (code: string): string => {
  if (code === "invalid_peer_url") return t("settings.federation.error.invalidPeerUrl");
  if (code === "peer_unreachable") return t("settings.federation.error.peerUnreachable");
  if (code === "peer_unauthorized") return t("settings.federation.error.peerUnauthorized");
  if (code === "peer_is_self") return t("settings.federation.error.peerIsSelf");
  if (code === "peer_exists") return t("settings.federation.error.peerExists");
  return t("settings.federation.error.generic");
};

const peerStatusText = (status: FederationPeerValue["status"]): string => {
  switch (status) {
    case "pending":
      return t("settings.federation.statusPending");
    case "online":
      return t("settings.federation.statusOnline");
    case "offline":
      return t("settings.federation.statusOffline");
    case "unauthorized":
      return t("settings.federation.statusUnauthorized");
  }
};

const tracksText = (count: number): string =>
  count === 1
    ? t("settings.federation.tracksOne")
    : t("settings.federation.tracksMany", { count: String(count) });

const duplicatesText = (count: number): string =>
  count === 1
    ? t("settings.federation.duplicatesOne")
    : t("settings.federation.duplicatesMany", { count: String(count) });

export const SettingsFederation = component(() =>
  Effect.gen(function* () {
    const federation = yield* FederationQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const peerForm = yield* useMachine(peerFormMachine);
    const grantForm = yield* useMachine(grantFormMachine);
    const peerActions = yield* useMachine(peerActionsMachine);
    const grantActions = yield* useMachine(grantActionsMachine);
    const copy = yield* useMachine(copyTokenMachine);

    const peerName = peerForm.select((state) => state.name);
    const peerUrl = peerForm.select((state) => state.url);
    const peerToken = peerForm.select((state) => Redacted.value(state.token));
    const addingPeer = computed(() => peerForm.matches("Adding"));
    const peerError = computed(() => {
      const state = peerForm.state();
      return state._tag === "Idle" ? state.errorCode : null;
    });
    const peerErrorLabel = computed(() => {
      const code = peerError();
      return code === null ? null : peerErrorText(code);
    });

    const grantName = grantForm.select((state) => state.name);
    const creatingGrant = computed(() => grantForm.matches("Creating"));
    const createdToken = computed(() => {
      const state = grantForm.state();
      return state._tag === "Idle" ? state.createdToken : null;
    });
    const grantFailed = computed(() => {
      const state = grantForm.state();
      return state._tag === "Idle" && state.failed;
    });

    const confirmingPeer = computed(() => {
      const state = peerActions.state();
      return state._tag === "Idle" ? state.confirming : null;
    });
    const confirmingGrant = computed(() => {
      const state = grantActions.state();
      return state._tag === "Idle" ? state.confirming : null;
    });
    const peersBusy = computed(
      () => peerActions.matches("Syncing") || peerActions.matches("Removing"),
    );
    const grantsBusy = computed(() => grantActions.matches("Revoking"));

    let pollTimer: ReturnType<typeof setInterval> | undefined;
    const stopPolling = () => {
      if (pollTimer === undefined) return;
      clearInterval(pollTimer);
      pollTimer = undefined;
    };
    watch(() => {
      const current = federation();
      const pending =
        AsyncResult.isSuccess(current) &&
        current.value.peers.some((peer) => peer.status === "pending");
      if (!pending) {
        stopPolling();
        return;
      }
      if (pollTimer === undefined) {
        pollTimer = setInterval(() => {
          void run(reactivity.invalidate([sonarKeys("federation")]));
        }, POLL_INTERVAL_MS);
      }
    });
    onCleanup(stopPolling);

    const retry = () => {
      void run(reactivity.invalidate([sonarKeys("federation")]));
    };

    const peerRow = (peer: FederationValue["peers"][number]) =>
      h.li(
        { class: styles.row },
        h.div(
          { class: styles.info },
          h.span({ class: styles.name }, peer.name),
          h.code({ class: styles.mono }, peer.url),
          h.span({ class: `chip ${ui.badge} ${styles.status}` }, peerStatusText(peer.status)),
          h.span({ class: styles.meta }, tracksText(peer.tracks)),
          h.span({ class: styles.meta }, duplicatesText(peer.duplicates)),
          h.span(
            { class: styles.meta },
            peer.lastSeenAt === null
              ? t("settings.federation.lastSeenNever")
              : t("settings.federation.lastSeen", { date: formatDate(peer.lastSeenAt) }),
          ),
        ),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
              disabled: peersBusy,
              onClick: () => peerActions.send.Sync({ peerId: peer.id }),
            },
            t("settings.federation.check"),
          ),
          h.button(
            {
              type: "button",
              class: `btn btn-danger btn-sm ${ui.btnDanger} ${ui.btnSm}`,
              disabled: peersBusy,
              onClick: () => peerActions.send.RequestRemove({ peerId: peer.id, name: peer.name }),
            },
            t("settings.federation.remove"),
          ),
        ),
      );

    const grantRow = (grant: FederationValue["grants"][number]) =>
      h.li(
        { class: styles.row },
        h.div(
          { class: styles.info },
          h.span({ class: styles.name }, grant.name),
          h.span(
            { class: styles.meta },
            t("settings.federation.createdAt", { date: formatDate(grant.createdAt) }),
          ),
          h.span(
            { class: styles.meta },
            grant.lastUsedAt === null
              ? t("settings.federation.lastUsedNever")
              : t("settings.federation.lastUsed", { date: formatDate(grant.lastUsedAt) }),
          ),
        ),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn btn-danger btn-sm ${ui.btnDanger} ${ui.btnSm}`,
              disabled: grantsBusy,
              onClick: () =>
                grantActions.send.RequestRevoke({ grantId: grant.id, name: grant.name }),
            },
            t("settings.federation.revoke"),
          ),
        ),
      );

    const peersPanel = (current: FederationValue) =>
      h.div(
        {
          class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
          "aria-labelledby": peersTitleId,
        },
        h.h3({ id: peersTitleId }, t("settings.federation.peersTitle")),
        Show({
          when: () => current.peers.length === 0,
          children: () => h.p({ class: `muted ${ui.muted}` }, t("settings.federation.peersEmpty")),
        }),
        h.ul(
          { class: styles.list, "aria-label": t("settings.federation.peersTitle") },
          For({
            each: () => current.peers,
            key: (peer) => peer.id,
            children: (peer) => peerRow(peer),
          }),
        ),
        h.form(
          {
            class: `settings-federation-form ${styles.form}`,
            novalidate: true,
            onSubmit: (event) => {
              event.preventDefault();
              peerForm.send.Submit();
            },
          },
          h.h4({ class: styles.name }, t("settings.federation.addPeerTitle")),
          h.div(
            { class: styles.field },
            h.label({ for: peerNameId }, t("settings.federation.peerName")),
            h.input({
              class: `input ${ui.input}`,
              id: peerNameId,
              autocomplete: "off",
              value: peerName,
              onInput: (event) =>
                peerForm.send.Edit({ field: "name", value: event.currentTarget.value }),
            }),
          ),
          h.div(
            { class: styles.field },
            h.label({ for: peerUrlId }, t("settings.federation.peerUrl")),
            h.input({
              class: `input ${ui.input}`,
              id: peerUrlId,
              autocomplete: "off",
              value: peerUrl,
              onInput: (event) =>
                peerForm.send.Edit({ field: "url", value: event.currentTarget.value }),
            }),
          ),
          h.div(
            { class: styles.field },
            h.label({ for: peerTokenId }, t("settings.federation.peerToken")),
            h.input({
              class: `input ${ui.input}`,
              type: "password",
              id: peerTokenId,
              autocomplete: "off",
              value: peerToken,
              onInput: (event) =>
                peerForm.send.Edit({ field: "token", value: event.currentTarget.value }),
            }),
          ),
          Show({
            when: () => peerErrorLabel() !== null,
            children: () =>
              h.p(
                { class: `field-error ${ui.error}`, role: "alert" },
                () => peerErrorLabel() ?? "",
              ),
          }),
          h.div(
            { class: styles.actions },
            h.button(
              {
                type: "submit",
                class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                disabled: addingPeer,
              },
              t("settings.federation.addPeer"),
            ),
          ),
        ),
      );

    const grantsPanel = (current: FederationValue) =>
      h.div(
        {
          class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
          "aria-labelledby": grantsTitleId,
        },
        h.h3({ id: grantsTitleId }, t("settings.federation.grantsTitle")),
        Show({
          when: () => current.grants.length === 0,
          children: () => h.p({ class: `muted ${ui.muted}` }, t("settings.federation.grantsEmpty")),
        }),
        h.ul(
          { class: styles.list, "aria-label": t("settings.federation.grantsTitle") },
          For({
            each: () => current.grants,
            key: (grant) => grant.id,
            children: (grant) => grantRow(grant),
          }),
        ),
        h.form(
          {
            class: `settings-federation-form ${styles.form}`,
            novalidate: true,
            onSubmit: (event) => {
              event.preventDefault();
              grantForm.send.Submit();
            },
          },
          h.h4({ class: styles.name }, t("settings.federation.addGrantTitle")),
          h.div(
            { class: styles.field },
            h.label({ for: grantNameId }, t("settings.federation.grantName")),
            h.input({
              class: `input ${ui.input}`,
              id: grantNameId,
              autocomplete: "off",
              value: grantName,
              onInput: (event) => grantForm.send.EditName({ value: event.currentTarget.value }),
            }),
          ),
          Show({
            when: grantFailed,
            children: () =>
              h.p(
                { class: `field-error ${ui.error}`, role: "alert" },
                t("settings.federation.grantFailed"),
              ),
          }),
          h.div(
            { class: styles.actions },
            h.button(
              {
                type: "submit",
                class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                disabled: creatingGrant,
              },
              t("settings.federation.createGrant"),
            ),
          ),
        ),
        Show({
          when: createdToken,
          children: (token) =>
            h.div(
              { class: `settings-federation-token ${styles.tokenBox}`, role: "status" },
              h.p({ class: styles.warning }, t("settings.federation.tokenOnce")),
              h.div(
                { class: styles.secret },
                h.code({ class: styles.token }, () => Redacted.value(token())),
                h.button(
                  {
                    type: "button",
                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                    disabled: copy.running,
                    onClick: () => copy.run(token()),
                  },
                  t("settings.federation.copy"),
                ),
                h.button(
                  {
                    type: "button",
                    class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                    onClick: () => grantForm.send.CloseToken(),
                  },
                  t("settings.federation.close"),
                ),
              ),
            ),
        }),
      );

    return h.section(
      {
        class: `settings-section settings-federation ${styles.section}`,
        "aria-labelledby": titleId,
      },
      h.div(
        { class: "settings-section-head" },
        h.h2({ id: titleId, class: ui.sectionTitle }, t("settings.federation.title")),
        h.p({ class: `muted ${ui.muted}` }, t("settings.federation.hint")),
      ),
      () =>
        AsyncResult.match(federation(), {
          onInitial: () => SkeletonRows(3),
          onFailure: (failure) =>
            isEndpointUnavailable(failure.cause)
              ? UnavailableNotice({
                  message: t("settings.unavailableOnServer"),
                  waiting: () => federation().waiting,
                  onRetry: retry,
                })
              : LoadError({
                  message: t("settings.federation.loadFailed"),
                  cause: failure.cause,
                  waiting: () => federation().waiting,
                  onRetry: retry,
                }),
          onSuccess: ({ value }) => [peersPanel(value), grantsPanel(value)],
        }),
      Show({
        when: () => confirmingPeer() !== null,
        children: () => {
          const pending = confirmingPeer();
          if (pending === null) return null;
          return ConfirmDialog({
            open: true,
            title: t("settings.federation.removeTitle", { name: pending.name }),
            message: t("settings.federation.removeDescription"),
            confirmLabel: t("settings.federation.confirmRemove"),
            danger: true,
            onConfirm: () => peerActions.send.ConfirmRemove(),
            onCancel: () => peerActions.send.Cancel(),
          });
        },
      }),
      Show({
        when: () => confirmingGrant() !== null,
        children: () => {
          const pending = confirmingGrant();
          if (pending === null) return null;
          return ConfirmDialog({
            open: true,
            title: t("settings.federation.revokeTitle", { name: pending.name }),
            message: t("settings.federation.revokeDescription"),
            confirmLabel: t("settings.federation.confirmRevoke"),
            danger: true,
            onConfirm: () => grantActions.send.ConfirmRevoke(),
            onCancel: () => grantActions.send.Cancel(),
          });
        },
      }),
    );
  }),
);
