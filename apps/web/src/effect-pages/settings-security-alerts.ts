import { Effect, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { For, Show, component } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { session } from "../lib/session.ts";
import { showToast } from "../lib/toast.ts";
import { ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { SecurityAlerts } from "./schemas.ts";
import { formatSecurityDay, securityEventSentence } from "./settings-security-format.ts";
import { t } from "../lib/locale.ts";

const styles = {
  region: css.class({ display: "flex", flexDirection: "column", gap: "2" }),
  banner: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
    padding: "3",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "warning",
    backgroundColor: "warningSoft",
  }),
  title: css.class({ margin: "0", fontSize: "sm", fontWeight: "semibold", color: "warning" }),
  list: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
    fontSize: "xs",
    lineHeight: 1.5,
    overflowWrap: "anywhere",
  }),
  actions: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
};

const SecurityAlertsQuery = Query.make({
  name: "sonar/SecurityAlerts",
  arg: Schema.Struct({ userId: Schema.String }),
  lookup: () =>
    fetchFailure(() => api.security.alerts()).pipe(Effect.flatMap(decodeInto(SecurityAlerts))),
  keys: () => [sonarKeys("auth")],
  staleTime: 0,
});

const chunksOf = (
  ids: ReadonlyArray<string>,
  size: number,
): ReadonlyArray<ReadonlyArray<string>> => {
  const chunks: Array<ReadonlyArray<string>> = [];
  for (let index = 0; index < ids.length; index += size) {
    chunks.push(ids.slice(index, index + size));
  }
  return chunks;
};

const uniqueIds = (ids: ReadonlyArray<string>): ReadonlyArray<string> => [...new Set(ids)];

const AlertsState = State({
  Idle: { dismissed: Schema.Array(Schema.String) },
  Marking: {
    dismissed: Schema.Array(Schema.String),
    ids: Schema.Array(Schema.String),
  },
});

const AlertsEvent = Event({
  Mark: { ids: Schema.Array(Schema.String) },
  $Marked: {},
  $Failed: {},
});

const alertsMachine = Machine.make({
  name: "settings-security-alerts",
  state: AlertsState,
  event: AlertsEvent,
  initial: () => AlertsState.Idle({ dismissed: [] }),
})
  .on(AlertsState.Idle, AlertsEvent.Mark, ({ state, event }) =>
    event.ids.length === 0
      ? state
      : AlertsState.Marking({ dismissed: state.dismissed, ids: event.ids }),
  )
  .task(
    AlertsState.Marking,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* Effect.forEach(
          chunksOf(state.ids, 50),
          (chunk) => fetchFailure(() => api.security.markSeen(chunk)),
          { discard: true },
        ).pipe(Effect.ensuring(reactivity.invalidate([sonarKeys("auth")])));
      }).pipe(
        Effect.tapError(() =>
          showToast({ message: t("settings.security.dismissFailed"), tone: "danger" }),
        ),
      ),
    {
      onSuccess: () => AlertsEvent.$Marked,
      onFailure: () => AlertsEvent.$Failed,
    },
  )
  .on(AlertsState.Marking, AlertsEvent.$Marked, ({ state }) =>
    AlertsState.Idle({ dismissed: uniqueIds([...state.dismissed, ...state.ids]) }),
  )
  .on(AlertsState.Marking, AlertsEvent.$Failed, ({ state }) =>
    AlertsState.Idle({ dismissed: state.dismissed }),
  );

export const SettingsSecurityBanner = component(() =>
  Effect.gen(function* () {
    const alerts = yield* SecurityAlertsQuery.use(() => ({
      userId: session.state().user?.id ?? "",
    }));
    const machine = yield* useMachine(alertsMachine);

    const dismissed = computed(() => {
      const state = machine.state();
      return new Set(state.dismissed);
    });
    const visible = computed(() => {
      const current = alerts();
      if (!AsyncResult.isSuccess(current)) return null;
      const hidden = dismissed();
      return {
        events: current.value.events.filter((event) => !hidden.has(event.id)),
        expiringTokens: current.value.expiringTokens,
      };
    });
    const events = computed(() => visible()?.events ?? []);
    const expiringTokens = computed(() => visible()?.expiringTokens ?? []);
    const hasAlerts = computed(() => events().length > 0 || expiringTokens().length > 0);
    const marking = computed(() => machine.matches("Marking"));

    return h.div(
      {
        class: `settings-security-alerts ${styles.region}`,
        role: "status",
        "aria-live": "polite",
      },
      () => {
        if (!hasAlerts()) return null;
        return h.div(
          { class: `settings-security-notice ${styles.banner}` },
          h.h3({ class: styles.title }, t("settings.security.alertsLabel")),
          h.ul(
            { class: styles.list },
            For({
              each: events,
              key: (event) => event.id,
              children: (event) => h.li(securityEventSentence(event)),
            }),
          ),
          h.ul(
            { class: styles.list },
            For({
              each: expiringTokens,
              key: (token) => token.id,
              children: (token) =>
                h.li(
                  t("settings.security.alertExpiring", {
                    name: token.name,
                    date: token.expiresAt === null ? "" : formatSecurityDay(token.expiresAt),
                  }),
                ),
            }),
          ),
          Show({
            when: () => events().length > 0,
            children: () =>
              h.div(
                { class: styles.actions },
                h.button(
                  {
                    type: "button",
                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                    disabled: marking,
                    onClick: () => machine.send.Mark({ ids: events().map((event) => event.id) }),
                  },
                  t("settings.security.alertsDismiss"),
                ),
              ),
          }),
        );
      },
    );
  }),
);
