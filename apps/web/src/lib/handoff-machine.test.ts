import { Machine } from "@typeonce/effect-machine";
import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vitest";
import {
  HandoffEvents,
  HandoffMachine,
  initialHandoffSnapshot,
  phaseOfSnapshot,
  startHandoffMachine,
  transitionHandoff,
} from "./handoff-machine.ts";

describe("HandoffMachine (S17-002)", () => {
  test("rejects ConfirmStarted from idle and ClaimStarted from remote without state change", () => {
    const idle = initialHandoffSnapshot();
    expect(phaseOfSnapshot(idle)).toBe("idle");

    const confirmFromIdle = transitionHandoff(
      idle,
      HandoffEvents.ConfirmStarted({ offerId: "o1", requestId: "r1" }),
    );
    expect(confirmFromIdle.changed).toBe(false);
    expect(phaseOfSnapshot(confirmFromIdle.next)).toBe("idle");

    const offered = transitionHandoff(
      idle,
      HandoffEvents.OfferPublished({ offerId: "o1", expiresAfterMs: 30_000 }),
    );
    expect(phaseOfSnapshot(offered.next)).toBe("offering");

    const confirming = transitionHandoff(
      offered.next,
      HandoffEvents.ConfirmStarted({ offerId: "o1", requestId: "r1" }),
    );
    expect(phaseOfSnapshot(confirming.next)).toBe("confirming");

    const remote = transitionHandoff(
      confirming.next,
      HandoffEvents.ConfirmSucceeded({ offerId: "o1", destinationName: "Phone" }),
    );
    expect(phaseOfSnapshot(remote.next)).toBe("remote");

    const claimFromRemote = transitionHandoff(
      remote.next,
      HandoffEvents.ClaimStarted({ offerId: "o2" }),
    );
    expect(claimFromRemote.changed).toBe(false);
    expect(phaseOfSnapshot(claimFromRemote.next)).toBe("remote");

    const duplicateConfirm = transitionHandoff(
      remote.next,
      HandoffEvents.ConfirmSucceeded({ offerId: "o1", destinationName: "Phone" }),
    );
    expect(duplicateConfirm.changed).toBe(false);
    expect(phaseOfSnapshot(duplicateConfirm.next)).toBe("remote");
  });

  test("expires an active offer via Effect TestClock and returns to idle with expired notice", async () => {
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const ref = yield* startHandoffMachine().pipe(Scope.provide(scope));
        yield* ref.send(HandoffEvents.OfferPublished({ offerId: "o1", expiresAfterMs: 15_000 }));
        expect((yield* ref.state).state.path).toBe("offering");

        yield* TestClock.adjust("14 seconds");
        expect((yield* ref.state).state.path).toBe("offering");

        yield* TestClock.adjust("1 second");
        const afterExpiry = yield* ref.state;
        yield* Scope.close(scope, Exit.void);
        return afterExpiry.state;
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(outcome.path).toBe("idle");
    if (outcome.path === "idle") {
      expect(outcome.value.notice).toBe("expired");
    }
  });

  test("stops cleanly when the scope closes mid-claiming and rejects subsequent sends", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const ref = yield* startHandoffMachine().pipe(Scope.provide(scope));
        yield* ref.send(HandoffEvents.ClaimStarted({ offerId: "o9" }));
        expect((yield* ref.state).state.path).toBe("claiming");

        yield* Scope.close(scope, Exit.void);
        const exit = yield* Effect.exit(ref.send(HandoffEvents.ClaimGranted()));
        expect(Exit.isFailure(exit)).toBe(true);
      }),
    );
  });

  test("declares all five phases and validates ConfirmFailed branching", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const init = yield* Machine.planInitial(HandoffMachine);
        const offered = yield* Machine.plan(
          HandoffMachine,
          init.state,
          HandoffEvents.OfferPublished({ offerId: "o1", expiresAfterMs: 10_000 }),
        );
        const confirming = yield* Machine.plan(
          HandoffMachine,
          offered.next,
          HandoffEvents.ConfirmStarted({ offerId: "o1", requestId: "r1" }),
        );
        const transient = yield* Machine.plan(
          HandoffMachine,
          confirming.next,
          HandoffEvents.ConfirmFailedTransient(),
        );
        expect(transient.next.state.path).toBe("offering");

        const confirmingAgain = yield* Machine.plan(
          HandoffMachine,
          transient.next,
          HandoffEvents.ConfirmStarted({ offerId: "o1", requestId: "r2" }),
        );
        const terminal = yield* Machine.plan(
          HandoffMachine,
          confirmingAgain.next,
          HandoffEvents.ConfirmFailedTerminal(),
        );
        expect(terminal.next.state.path).toBe("idle");
      }),
    );
  });
});
