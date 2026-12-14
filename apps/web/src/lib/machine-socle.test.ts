import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";
import { Actor, Event, Machine, simulate, State } from "sigil/machine";
import { describe, expect, test } from "vitest";

const DemoState = State({
  Idle: {},
  Waiting: {},
  Expired: {},
});

const DemoEvents = Event({
  Start: {},
  Confirm: {},
  $Deadline: {},
});

const DemoMachine = Machine.make({
  name: "Demo",
  state: DemoState,
  event: DemoEvents,
  initial: DemoState.Idle,
})
  .on(DemoState.Idle, DemoEvents.Start, () => DemoState.Waiting)
  .timeout(DemoState.Waiting, {
    duration: "5 seconds",
    event: DemoEvents.$Deadline,
  })
  .on(DemoState.Waiting, DemoEvents.$Deadline, () => DemoState.Expired)
  .on(DemoState.Waiting, DemoEvents.Confirm, () => DemoState.Idle);

describe("sigil/machine socle", () => {
  test("accepts allowed transitions, rejects forbidden ones without state change", async () => {
    const result = await Effect.runPromise(
      simulate(DemoMachine, [DemoEvents.Confirm, DemoEvents.Start]),
    );
    expect(result.states.map((state) => state._tag)).toEqual(["Idle", "Waiting"]);
  });

  test("advances state-scoped timers with TestClock and stops cleanly on scope close", async () => {
    const finalTag = await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const actor = yield* Actor.make(DemoMachine).pipe(Scope.provide(scope));
        expect(actor.can.Confirm()).toBe(false);
        expect(actor.can.Start()).toBe(true);

        actor.send.Start();
        expect(actor.state()._tag).toBe("Waiting");

        yield* TestClock.adjust("5 seconds");
        const expired = actor.state()._tag;

        yield* Scope.close(scope, Exit.void);
        actor.send.Confirm();
        expect(actor.state()._tag).toBe("Expired");
        return expired;
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(finalTag).toBe("Expired");
  });
});
