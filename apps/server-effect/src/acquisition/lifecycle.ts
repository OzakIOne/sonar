import type { AcquisitionStatus } from "@sonar/contract/domain";
import { Machine } from "@typeonce/effect-machine";
import { Effect, Schema } from "effect";

export class InvalidAcquisitionTransitionError extends Schema.TaggedError<
  InvalidAcquisitionTransitionError,
  { readonly brand: unique symbol }
>()("InvalidAcquisitionTransitionError", {
  from: Schema.String,
  to: Schema.String,
}) {}

export const AcquisitionLifecycleRoot = Machine.state({
  states: {
    queued: {},
    resolving: {},
    downloading: {},
    importing: {},
    done: { type: "final" },
    failed: { type: "final" },
    canceled: { type: "final" },
  },
});

export const AcquisitionLifecycleEvents = Machine.events({
  Resolve: {},
  Download: {},
  Import: {},
  Complete: {},
  Fail: {},
  Cancel: {},
});

export const AcquisitionLifecycleMachine = Machine.make({
  root: AcquisitionLifecycleRoot,
  events: AcquisitionLifecycleEvents,
}).handle({
  initial: { target: "queued" },
  states: {
    queued: {
      on: {
        Resolve: { target: "resolving" },
        Fail: { target: "failed" },
        Cancel: { target: "canceled" },
      },
    },
    resolving: {
      on: {
        Download: { target: "downloading" },
        Fail: { target: "failed" },
        Cancel: { target: "canceled" },
      },
    },
    downloading: {
      on: {
        Import: { target: "importing" },
        Fail: { target: "failed" },
        Cancel: { target: "canceled" },
      },
    },
    importing: {
      on: {
        Complete: { target: "done" },
        Fail: { target: "failed" },
        Cancel: { target: "canceled" },
      },
    },
    done: {},
    failed: {},
    canceled: {},
  },
});

type AcquisitionEvent = Machine.Machine.EventInput<
  Machine.Machine.Event<typeof AcquisitionLifecycleMachine>
>;

const eventForTarget = (to: AcquisitionStatus): AcquisitionEvent | null => {
  switch (to) {
    case "resolving":
      return AcquisitionLifecycleEvents.Resolve();
    case "downloading":
      return AcquisitionLifecycleEvents.Download();
    case "importing":
      return AcquisitionLifecycleEvents.Import();
    case "done":
      return AcquisitionLifecycleEvents.Complete();
    case "failed":
      return AcquisitionLifecycleEvents.Fail();
    case "canceled":
      return AcquisitionLifecycleEvents.Cancel();
    case "queued":
      return null;
  }
};

const terminalStatuses: ReadonlySet<string> = new Set(
  Machine.stateNodes(AcquisitionLifecycleMachine)
    .filter((node) => node.type === "final")
    .map((node) => node.path),
);

export const isTerminalAcquisitionStatus = (status: AcquisitionStatus): boolean =>
  terminalStatuses.has(status);

const snapshotForStatus = (status: AcquisitionStatus) =>
  Effect.gen(function* () {
    const queued = (yield* Machine.planInitial(AcquisitionLifecycleMachine)).state;
    if (status === "queued") return queued;
    if (status === "failed") {
      return (yield* Machine.plan(
        AcquisitionLifecycleMachine,
        queued,
        AcquisitionLifecycleEvents.Fail(),
      )).next;
    }
    if (status === "canceled") {
      return (yield* Machine.plan(
        AcquisitionLifecycleMachine,
        queued,
        AcquisitionLifecycleEvents.Cancel(),
      )).next;
    }
    const resolving = (yield* Machine.plan(
      AcquisitionLifecycleMachine,
      queued,
      AcquisitionLifecycleEvents.Resolve(),
    )).next;
    if (status === "resolving") return resolving;
    const downloading = (yield* Machine.plan(
      AcquisitionLifecycleMachine,
      resolving,
      AcquisitionLifecycleEvents.Download(),
    )).next;
    if (status === "downloading") return downloading;
    const importing = (yield* Machine.plan(
      AcquisitionLifecycleMachine,
      downloading,
      AcquisitionLifecycleEvents.Import(),
    )).next;
    if (status === "importing") return importing;
    return (yield* Machine.plan(
      AcquisitionLifecycleMachine,
      importing,
      AcquisitionLifecycleEvents.Complete(),
    )).next;
  });

export const planAcquisitionTransition = (input: {
  readonly from: AcquisitionStatus;
  readonly to: AcquisitionStatus;
  readonly currentProgress: number;
  readonly nextProgress?: number;
}): Effect.Effect<
  { readonly status: AcquisitionStatus; readonly progress: number },
  InvalidAcquisitionTransitionError
> =>
  Effect.gen(function* () {
    const event = eventForTarget(input.to);
    if (event === null) {
      return yield* Effect.fail(
        new InvalidAcquisitionTransitionError({ from: input.from, to: input.to }),
      );
    }
    const snapshot = yield* snapshotForStatus(input.from).pipe(
      Effect.mapError(
        () => new InvalidAcquisitionTransitionError({ from: input.from, to: input.to }),
      ),
    );
    const planned = yield* Machine.plan(AcquisitionLifecycleMachine, snapshot, event).pipe(
      Effect.mapError(
        () => new InvalidAcquisitionTransitionError({ from: input.from, to: input.to }),
      ),
    );
    const changed = planned.microsteps.some((step) => step.changed);
    if (!changed || planned.next.state.path !== input.to) {
      return yield* Effect.fail(
        new InvalidAcquisitionTransitionError({ from: input.from, to: input.to }),
      );
    }
    const clampedProgress =
      input.nextProgress === undefined
        ? input.currentProgress
        : Math.max(input.currentProgress, Math.min(1, input.nextProgress));
    return {
      status: planned.next.state.path,
      progress: clampedProgress,
    };
  });
