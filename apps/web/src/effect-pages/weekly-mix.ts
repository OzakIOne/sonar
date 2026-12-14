import { WeeklyMix as WeeklyMixSchema } from "@sonar/api-client/schemas";
import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { Route } from "sigil/router";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatDuration } from "../lib/format.ts";
import { playQueue } from "../lib/player.ts";
import { session } from "../lib/session.ts";
import { LoadError, PlayIcon, ui } from "./page-kit.ts";
import { apiFailure } from "./queries.ts";

const t = createTranslator("fr");
const panelId = "weekly-mix-selection";

const mixKeys = Route.keys<{ weekly: string }>();

export const WeeklyMixScope = Schema.Struct({ userId: Schema.String, version: Schema.Number });
export type WeeklyMixScope = typeof WeeklyMixScope.Type;

const styles = {
  card: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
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
  title: css.class({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1",
  }),
  duration: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    color: "fgMuted",
  }),
};

const ensureCurrent = (scope: WeeklyMixScope) =>
  Effect.suspend(() => (session.isCurrent(scope) ? Effect.void : Effect.interrupt));

const GetWeeklyMixQuery = Query.make({
  name: "discover/GetWeeklyMix",
  arg: WeeklyMixScope,
  lookup: Effect.fn("WeeklyMix.get")(function* (scope) {
    yield* ensureCurrent(scope);
    const mix = yield* Effect.tryPromise({
      try: (signal) => api.mixes.weekly(signal),
      catch: apiFailure,
    });
    yield* ensureCurrent(scope);
    return mix;
  }),
  keys: (scope) => [mixKeys("weekly", `${scope.userId}:${scope.version}`)],
  staleTime: 0,
});

const openMachine = valueMachine({
  name: "weekly-mix-open",
  schema: Schema.Boolean,
  initial: false,
  events: { Toggle: {} },
  on: { Toggle: (open) => !open },
});

const PlayState = State({
  Idle: {},
  Playing: { scope: WeeklyMixScope, trackIds: Schema.Array(Schema.String) },
  Failed: {},
});

const PlayEvent = Event({
  Play: { scope: WeeklyMixScope, trackIds: Schema.Array(Schema.String) },
  $Succeeded: {},
  $Failed: {},
  Reset: {},
});

const playMixTracksMachine = Machine.make({
  name: "weekly-mix-play",
  state: PlayState,
  event: PlayEvent,
  initial: PlayState.Idle,
})
  .on([PlayState.Idle, PlayState.Failed], PlayEvent.Play, ({ event }) =>
    PlayState.Playing({ scope: event.scope, trackIds: event.trackIds }),
  )
  .on(PlayState.Playing, PlayEvent.$Succeeded, () => PlayState.Idle)
  .on(PlayState.Playing, PlayEvent.$Failed, () => PlayState.Failed)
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
  );

const WeeklyMixPanel = component((props: WeeklyMixScope) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const mixResult = yield* GetWeeklyMixQuery.use(() => props);
    const play = yield* useMachine(playMixTracksMachine);

    const playing = () => play.matches("Playing");
    const playFailed = () => play.matches("Failed");

    const status = computed(() => {
      const current = mixResult();
      if (current.waiting || !AsyncResult.isSuccess(current)) return "";
      const mix: typeof WeeklyMixSchema.Type = current.value;
      return mix.state === "ready"
        ? countLabel({ count: mix.items.length, noun: "tracks" })
        : t(
            mix.reason === "insufficient_signal"
              ? "discover.mix.insufficientSignal"
              : "discover.mix.noCandidate",
          );
    });

    const onRetry = () => {
      void run(reactivity.invalidate([mixKeys("weekly", `${props.userId}:${props.version}`)]));
    };

    const playFailedNotice = Show({
      when: playFailed,
      children: () => LoadError({ message: t("discover.mix.playFailed") }),
    });
    const panelContent = Show({
      when: () => {
        const current = mixResult();
        return current.waiting || AsyncResult.isInitial(current);
      },
      children: () =>
        h.progress({ "aria-label": t("discover.mix.loading") }, t("discover.mix.loading")),
      fallback: Show({
        when: () => AsyncResult.isFailure(mixResult()),
        children: () =>
          LoadError({
            message: t("discover.mix.loadFailed"),
            onRetry,
          }),
        fallback: Show({
          when: () => {
            const current = mixResult();
            return AsyncResult.isSuccess(current) && current.value.state === "ready"
              ? current.value
              : null;
          },
          children: (mix) => [
            h.button(
              {
                type: "button",
                class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                disabled: playing,
                onClick: () =>
                  play.send.Play({
                    scope: props,
                    trackIds: mix().items.map((track) => track.id),
                  }),
              },
              PlayIcon(),
              () => t(playing() ? "discover.mix.preparing" : "discover.mix.play"),
            ),
            playFailedNotice,
            h.ol(
              { class: `weekly-mix-tracks ${styles.list}` },
              For({
                each: () => mix().items,
                key: (track) => track.id,
                children: (track) =>
                  h.li(
                    h.div(
                      { class: `row ${styles.row}` },
                      h.div(
                        { class: `title ${styles.title}` },
                        h.span(track.title),
                        h.small({ class: ui.muted }, track.artistNames.join(", ")),
                      ),
                      h.span(
                        { class: `mono muted ${styles.duration}` },
                        formatDuration(track.durationMs / 1000),
                      ),
                    ),
                  ),
              }),
            ),
          ],
        }),
      }),
    });
    return [h.div({ role: "status", class: `muted ${ui.muted}` }, status), panelContent];
  }),
);

export const WeeklyMix = component((props: WeeklyMixScope) =>
  Effect.gen(function* () {
    const open = yield* useMachine(openMachine);

    return h.section(
      { class: `panel weekly-mix ${ui.card} ${styles.card}` },
      h.h2({ class: ui.sectionTitle }, t("discover.mix.title")),
      h.p({ class: `muted ${ui.muted}` }, t("discover.mix.description")),
      h.button(
        {
          type: "button",
          class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
          "aria-expanded": () => (open.value() ? "true" : "false"),
          "aria-controls": panelId,
          onClick: () => open.send.Toggle(),
        },
        () => t(open.value() ? "discover.mix.close" : "discover.mix.open"),
      ),
      h.div(
        { id: panelId, hidden: () => !open.value() },
        Show({
          when: open.value,
          fallback: h.div({ role: "status", class: `muted ${ui.muted}` }),
          children: () => WeeklyMixPanel(props),
        }),
      ),
    );
  }),
);

export const WeeklyMixCard = WeeklyMix;
