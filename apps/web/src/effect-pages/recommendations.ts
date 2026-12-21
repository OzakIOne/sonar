import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { Route } from "sigil/router";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration } from "../lib/format.ts";
import { t } from "../lib/locale.ts";
import { playQueue } from "../lib/player.ts";
import { session } from "../lib/session.ts";
import { showToast } from "../lib/toast.ts";
import { LoadError, PlayIcon, ui } from "./page-kit.ts";
import { apiFailure } from "./queries.ts";

export const RecommendationsScope = Schema.Struct({
  userId: Schema.String,
  version: Schema.Number,
});
export type RecommendationsScope = typeof RecommendationsScope.Type;

const scopeKeys = Route.keys<{ recommendations: string }>();

const styles = {
  card: css.class({ display: "flex", flexDirection: "column", gap: "3" }),
  actions: css.class({ display: "flex", flexWrap: "wrap", gap: "2" }),
  list: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    paddingBlock: "1.5",
  }),
  title: css.class({ display: "flex", flexDirection: "column", minWidth: "0", flex: "1" }),
  duration: css.class({ fontFamily: "mono", fontSize: "xs", color: "fgMuted" }),
};

const emptyReasonKey = (reason: string) =>
  reason === "disabled"
    ? ("discover.recommendations.empty.disabled" as const)
    : reason === "no_local_match"
      ? ("discover.recommendations.empty.noLocalMatch" as const)
      : ("discover.recommendations.empty.noSignal" as const);

const ensureCurrent = (scope: RecommendationsScope) =>
  Effect.suspend(() => (session.isCurrent(scope) ? Effect.void : Effect.interrupt));

const GetRecommendationsQuery = Query.make({
  name: "discover/GetRecommendations",
  arg: RecommendationsScope,
  lookup: Effect.fn("Recommendations.list")(function* () {
    // The scope is part of the query key: another account reads another cache entry, so a
    // fetch that lands after an account switch cannot reach the wrong component.
    return yield* Effect.tryPromise({
      try: (signal) => api.recommendations.list({ limit: 30 }, signal),
      catch: apiFailure,
    });
  }),
  keys: (scope) => [scopeKeys("recommendations", `${scope.userId}:${scope.version}`)],
  staleTime: 120_000,
});

const PlayState = State({
  Idle: {},
  Playing: { scope: RecommendationsScope, trackIds: Schema.Array(Schema.String) },
  Saving: { scope: RecommendationsScope, trackIds: Schema.Array(Schema.String) },
  Failed: {},
});

const PlayEvent = Event({
  Play: { scope: RecommendationsScope, trackIds: Schema.Array(Schema.String) },
  Save: { scope: RecommendationsScope, trackIds: Schema.Array(Schema.String) },
  $Succeeded: {},
  $Saved: {},
  $Failed: {},
  Reset: {},
});

const actionMachine = Machine.make({
  name: "recommendations-action",
  state: PlayState,
  event: PlayEvent,
  initial: PlayState.Idle,
})
  .on([PlayState.Idle, PlayState.Failed], PlayEvent.Play, ({ event }) =>
    PlayState.Playing({ scope: event.scope, trackIds: event.trackIds }),
  )
  .on([PlayState.Idle, PlayState.Failed], PlayEvent.Save, ({ event }) =>
    PlayState.Saving({ scope: event.scope, trackIds: event.trackIds }),
  )
  .on(PlayState.Playing, PlayEvent.$Succeeded, () => PlayState.Idle)
  .on(PlayState.Saving, PlayEvent.$Saved, () => PlayState.Idle)
  .on([PlayState.Playing, PlayState.Saving], PlayEvent.$Failed, () => PlayState.Failed)
  .onAny(PlayEvent.Reset, () => PlayState.Idle)
  .task(PlayState.Playing, ({ state }) =>
    Effect.forEach(
      state.trackIds,
      (id) =>
        ensureCurrent(state.scope).pipe(
          Effect.andThen(
            Effect.tryPromise({
              try: (signal) => api.library.track(id, signal),
              catch: apiFailure,
            }),
          ),
        ),
      { concurrency: 4 },
    ).pipe(
      Effect.flatMap((tracks) =>
        Effect.sync(() => {
          if (session.isCurrent(state.scope)) {
            playQueue({ tracks, start: 0, preserveOrder: true });
          }
        }),
      ),
      Effect.as(PlayEvent.$Succeeded),
      Effect.catch(() => Effect.succeed(PlayEvent.$Failed)),
    ),
  )
  .task(PlayState.Saving, ({ state }) => {
    const name = t("discover.recommendations.saveName", {
      date: new Date().toISOString().slice(0, 10),
    });
    return Effect.gen(function* () {
      yield* ensureCurrent(state.scope);
      yield* Effect.tryPromise({
        try: () =>
          api.playlists.create({
            name,
            mode: "manual",
            items: state.trackIds.map((trackId) => ({ trackId })),
          }),
        catch: apiFailure,
      });
      yield* showToast({ message: t("discover.recommendations.saved", { name }), tone: "success" });
    }).pipe(
      Effect.as(PlayEvent.$Saved),
      Effect.catch(() => Effect.succeed(PlayEvent.$Failed)),
    );
  });

const panelKeys = {
  loading: "discover.recommendations.loading",
  loadFailed: "discover.recommendations.loadFailed",
  play: "discover.recommendations.play",
  preparing: "discover.recommendations.preparing",
  playFailed: "discover.recommendations.playFailed",
  save: "discover.recommendations.save",
  saving: "discover.recommendations.saving",
} as const;

export const Recommendations = component((props: RecommendationsScope) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const page = yield* GetRecommendationsQuery.use(() => props);
    const action = yield* useMachine(actionMachine);

    const status = computed(() => {
      const current = page();
      if (current.waiting || !AsyncResult.isSuccess(current)) return "";
      return current.value.state === "ready"
        ? countLabel({ count: current.value.items.length, noun: "tracks" })
        : t(emptyReasonKey(current.value.reason));
    });

    const loading = () => {
      const current = page();
      return current.waiting || AsyncResult.isInitial(current);
    };

    const failed = () => AsyncResult.isFailure(page());

    const ready = () => {
      const current = page();
      return AsyncResult.isSuccess(current) && current.value.state === "ready"
        ? current.value
        : null;
    };

    const failedNotice = Show({
      when: () => (action.matches("Failed") ? true : null),
      children: () => LoadError({ message: t(panelKeys.playFailed) }),
    });

    const onRetry = () => {
      void run(
        reactivity.invalidate([scopeKeys("recommendations", `${props.userId}:${props.version}`)]),
      );
    };

    const panelContent = Show({
      when: loading,
      children: () => h.progress({ "aria-label": t(panelKeys.loading) }, t(panelKeys.loading)),
      fallback: Show({
        when: failed,
        children: () => LoadError({ message: t(panelKeys.loadFailed), onRetry }),
        fallback: Show({
          when: ready,
          children: (selection) => {
            const items = () => selection().items;
            const trackIds = () => items().map((item) => item.id);
            return [
              h.div(
                { class: `actions ${styles.actions}` },
                h.button(
                  {
                    type: "button",
                    class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                    disabled: () => action.matches("Playing") || action.matches("Saving"),
                    onClick: () => action.send.Play({ scope: props, trackIds: trackIds() }),
                  },
                  PlayIcon(),
                  () => t(action.matches("Playing") ? panelKeys.preparing : panelKeys.play),
                ),
                h.button(
                  {
                    type: "button",
                    class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                    disabled: () => action.matches("Playing") || action.matches("Saving"),
                    onClick: () => action.send.Save({ scope: props, trackIds: trackIds() }),
                  },
                  () => t(action.matches("Saving") ? panelKeys.saving : panelKeys.save),
                ),
              ),
              failedNotice,
              h.ol(
                { class: `recommendations ${styles.list}` },
                For({
                  each: items,
                  key: (item) => item.id,
                  children: (item) => {
                    const basis = () =>
                      item.seed === null
                        ? t("discover.recommendations.basis.collaborative")
                        : t("discover.recommendations.basis.similar", { title: item.seed.title });
                    return h.li(
                      h.div(
                        { class: `row ${styles.row}` },
                        h.div(
                          { class: `title ${styles.title}` },
                          h.span(item.title),
                          h.small({ class: ui.muted }, item.artistNames.join(", ")),
                          h.small({ class: `muted ${ui.muted}`, "data-basis": item.basis }, basis),
                        ),
                        h.span(
                          { class: `mono muted ${styles.duration}` },
                          formatDuration(item.durationMs / 1000),
                        ),
                      ),
                    );
                  },
                }),
              ),
            ];
          },
        }),
      }),
    });

    return h.section(
      { class: `panel recommendations-panel ${ui.card} ${styles.card}` },
      h.h2({ class: ui.sectionTitle }, t("discover.recommendations.title")),
      h.p({ class: `muted ${ui.muted}` }, t("discover.recommendations.description")),
      h.div(
        { class: "recommendations-body" },
        h.div({ role: "status", class: `muted ${ui.muted}` }, status),
        panelContent,
      ),
    );
  }),
);
