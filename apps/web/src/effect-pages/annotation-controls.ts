import type { AnnotationTargetType } from "@sonar/api-client";
import { Effect, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { computed, fromStream, watch } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import { session } from "../lib/session.ts";
import { showToast } from "../lib/toast.ts";
import { FavoriteButton } from "./favorite-button.ts";
import { ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { Annotation } from "./schemas.ts";

const styles = {
  root: css.class({ display: "inline-flex", alignItems: "center", gap: "2" }),
  rating: css.class({ flexShrink: "0", paddingInline: "2" }),
};

const ratings = [1, 2, 3, 4, 5] as const;

const AnnotationQuery = Query.make({
  name: "sonar/Annotation",
  arg: Schema.Struct({
    userId: Schema.String,
    targetType: Schema.Literals(["track", "album", "artist"]),
    targetId: Schema.String,
  }),
  lookup: ({ targetType, targetId }) =>
    fetchFailure(() => api.library.annotation({ targetType, targetId })).pipe(
      Effect.flatMap(decodeInto(Annotation)),
    ),
  keys: () => [sonarKeys("annotations")],
  staleTime: 0,
});

const Change = Schema.Struct({
  favorite: Schema.optionalKey(Schema.Boolean),
  rating: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});

const AnnotationState = State({
  Idle: { saved: Schema.NullOr(Annotation) },
  Saving: { shown: Annotation, previous: Annotation, change: Change },
});

const AnnotationEvent = Event({
  Changed: { current: Annotation, change: Change },
  Refreshed: {},
  $Saved: { annotation: Annotation },
  $Failed: {},
});

const annotationMachine = Machine.make({
  name: "annotation",
  state: AnnotationState,
  event: AnnotationEvent,
  initial: () => AnnotationState.Idle({ saved: null }),
})
  .on(AnnotationState.Idle, AnnotationEvent.Changed, ({ event }) =>
    AnnotationState.Saving({
      shown: { ...event.current, ...event.change },
      previous: event.current,
      change: event.change,
    }),
  )
  .on(AnnotationState.Idle, AnnotationEvent.Refreshed, () => AnnotationState.Idle({ saved: null }))
  .on(AnnotationState.Saving, AnnotationEvent.$Saved, ({ event }) =>
    AnnotationState.Idle({ saved: event.annotation }),
  )
  .on(AnnotationState.Saving, AnnotationEvent.$Failed, ({ state }) =>
    AnnotationState.Idle({ saved: state.previous }),
  )
  .task(AnnotationState.Saving, ({ state }) =>
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity;
      const { targetType, targetId } = state.shown;
      return yield* fetchFailure(() =>
        api.library.annotate({ targetType, targetId, change: state.change }),
      ).pipe(
        Effect.flatMap(decodeInto(Annotation)),
        Effect.matchEffect({
          onSuccess: (annotation) =>
            reactivity
              .invalidate([sonarKeys("annotations")])
              .pipe(Effect.as(AnnotationEvent.$Saved({ annotation }))),
          onFailure: () =>
            showToast({ message: t("annotation.failed"), tone: "danger" }).pipe(
              Effect.as(AnnotationEvent.$Failed),
            ),
        }),
      );
    }),
  );

interface AnnotationControlsProps {
  readonly targetType: AnnotationTargetType;
  readonly targetId: string;
  readonly withFavorite: boolean;
}

const AccountAnnotationControls = component(
  (props: AnnotationControlsProps & { readonly userId: string }) =>
    Effect.gen(function* () {
      const result = yield* AnnotationQuery.use(() => ({
        userId: props.userId,
        targetType: props.targetType,
        targetId: props.targetId,
      }));
      const handle = yield* useMachine(annotationMachine);

      watch(() => {
        const current = result();
        if (AsyncResult.isSuccess(current) && !current.waiting) handle.send.Refreshed();
      });

      const shown = computed(() => {
        const state = handle.state();
        if (state._tag === "Saving") return state.shown;
        if (state.saved !== null) return state.saved;
        const current = result();
        return AsyncResult.isSuccess(current) ? current.value : null;
      });
      const saving = () => handle.matches("Saving");
      const rating = () => String(shown()?.rating ?? "");
      const change = (next: typeof Change.Type) => {
        const current = shown();
        if (current !== null) handle.send.Changed({ current, change: next });
      };

      return Show({
        when: () => shown() !== null,
        children: () =>
          h.span(
            { class: `annotation-controls ${styles.root}` },
            props.withFavorite
              ? FavoriteButton({
                  favorite: () => shown()?.favorite === true,
                  saving,
                  onToggle: (favorite) => change({ favorite }),
                })
              : null,
            h.select(
              {
                class: `select ${ui.select} ${styles.rating}`,
                "aria-label": t("annotation.rating"),
                "aria-busy": () => (saving() ? "true" : undefined),
                title: t("annotation.rating"),
                value: rating,
                disabled: saving,
                onChange: (event) => {
                  const value = event.currentTarget.value;
                  change({ rating: value === "" ? null : Number(value) });
                },
              },
              h.option({ value: "", "aria-label": t("annotation.unrated") }, "☆"),
              ...ratings.map((value) =>
                h.option({ value: String(value) }, t("annotation.stars", { rating: value })),
              ),
            ),
          ),
      });
    }),
);

export const AnnotationControls = component((props: AnnotationControlsProps) =>
  Effect.gen(function* () {
    const current = yield* fromStream(session.changes, session.state());
    return For({
      each: () => [current().user?.id ?? ""],
      children: (userId) => AccountAnnotationControls({ ...props, userId }),
    });
  }),
);
