import { LocalMachine, Machine } from "@typeonce/effect-machine";
import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vitest";

const DemoRoot = Machine.state({
  states: {
    Idle: {},
    Waiting: {},
    Expired: {},
  },
});

const DemoEvents = Machine.events({
  Start: {},
  Confirm: {},
});

const DemoMachine = Machine.make({
  root: DemoRoot,
  events: DemoEvents,
  timers: {
    deadline: "5 seconds",
  },
}).handle({
  initial: { target: "Idle" },
  states: {
    Idle: {
      on: {
        Start: { target: "Waiting" },
      },
    },
    Waiting: {
      invoke: {
        src: "deadline",
        onDone: { target: "Expired" },
      },
      on: {
        Confirm: { target: "Idle" },
      },
    },
    Expired: {},
  },
});

describe("@typeonce/effect-machine socle (S17-001)", () => {
  test("accepts allowed transitions, rejects forbidden ones without state change", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const init = yield* Machine.planInitial(DemoMachine);
        expect(init.state.state.path).toBe("Idle");
        expect(yield* Machine.can(DemoMachine, init.state, DemoEvents.Confirm())).toBe(false);

        const rejected = yield* Machine.plan(DemoMachine, init.state, DemoEvents.Confirm());
        expect(rejected.next.state.path).toBe("Idle");
        expect(rejected.microsteps.some((step) => step.changed)).toBe(false);

        const started = yield* Machine.plan(DemoMachine, init.state, DemoEvents.Start());
        expect(started.next.state.path).toBe("Waiting");
        expect(started.microsteps.some((step) => step.changed)).toBe(true);
        return started.next.state.path;
      }),
    );
    expect(result).toBe("Waiting");
  });

  test("advances state-scoped timers with TestClock and stops cleanly on scope close", async () => {
    const finalPath = await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const ref = yield* LocalMachine.start(DemoMachine).pipe(Scope.provide(scope));
        yield* ref.send(DemoEvents.Start());
        expect((yield* ref.state).state.path).toBe("Waiting");

        yield* TestClock.adjust("5 seconds");
        const expired = (yield* ref.state).state.path;

        yield* Scope.close(scope, Exit.void);
        const afterClose = yield* Effect.exit(ref.send(DemoEvents.Confirm()));
        expect(Exit.isFailure(afterClose)).toBe(true);
        return expired;
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(finalPath).toBe("Expired");
  });
});
