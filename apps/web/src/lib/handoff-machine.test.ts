import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vitest";
import {
  connectionPhaseOf,
  HANDOFF_POLL_INTERVAL_MS,
  HANDOFF_SSE_RECONNECT_MS,
  HandoffEffects,
  HandoffStreamError,
  noticeOfWorkflow,
  phaseOfWorkflow,
  startHandoffConnectionMachine,
  startHandoffWorkflowMachine,
  type HandoffEffectsShape,
} from "./handoff-machine.ts";

const makeMockEffects = (overrides?: Partial<HandoffEffectsShape>): HandoffEffectsShape => ({
  runEventStream: () => Effect.never,
  pollSourceOffer: () => Effect.void,
  pollDestinationClaim: () => Effect.void,
  ...overrides,
});

describe("HandoffMachine (sigil/machine)", () => {
  test("rejects ConfirmStarted from idle and ClaimStarted from remote without state change", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const actor = yield* startHandoffWorkflowMachine();
          expect(phaseOfWorkflow(actor.state())).toBe("idle");

          actor.send.ConfirmStarted({ offerId: "o1", requestId: "r1" });
          expect(phaseOfWorkflow(actor.state())).toBe("idle");

          actor.send.OfferPublished({ offerId: "o1", expiresAfterMs: 30_000 });
          expect(phaseOfWorkflow(actor.state())).toBe("offering");

          actor.send.ConfirmStarted({ offerId: "o1", requestId: "r1" });
          expect(phaseOfWorkflow(actor.state())).toBe("confirming");

          actor.send.ConfirmSucceeded({ offerId: "o1", destinationName: "Phone" });
          expect(phaseOfWorkflow(actor.state())).toBe("remote");

          actor.send.ClaimStarted({ offerId: "o2" });
          expect(phaseOfWorkflow(actor.state())).toBe("remote");

          actor.send.ConfirmSucceeded({ offerId: "o1", destinationName: "Phone" });
          expect(phaseOfWorkflow(actor.state())).toBe("remote");
        }),
      ).pipe(Effect.provideService(HandoffEffects, makeMockEffects())),
    );
  });

  test("polls source offer every 1.5 s, expires offer via TestClock, and stops polling on exit", async () => {
    const polledOffers: Array<string> = [];
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const actor = yield* startHandoffWorkflowMachine().pipe(Scope.provide(scope));
        actor.send.OfferPublished({ offerId: "o1", expiresAfterMs: 4_500 });
        expect(phaseOfWorkflow(actor.state())).toBe("offering");

        yield* TestClock.adjust(`${HANDOFF_POLL_INTERVAL_MS} millis`);
        yield* TestClock.adjust(`${HANDOFF_POLL_INTERVAL_MS} millis`);
        expect(polledOffers).toEqual(["o1", "o1"]);
        expect(phaseOfWorkflow(actor.state())).toBe("offering");

        yield* TestClock.adjust(`${HANDOFF_POLL_INTERVAL_MS} millis`);
        const afterExpiry = actor.state();
        expect(phaseOfWorkflow(afterExpiry)).toBe("idle");

        const countAtExpiry = polledOffers.length;
        yield* TestClock.adjust("10 seconds");
        expect(polledOffers.length).toBe(countAtExpiry);

        yield* Scope.close(scope, Exit.void);
        return afterExpiry;
      }).pipe(
        Effect.provideService(
          HandoffEffects,
          makeMockEffects({
            pollSourceOffer: (offerId) =>
              Effect.sync(() => {
                polledOffers.push(offerId);
              }),
          }),
        ),
        Effect.provide(TestClock.layer()),
      ),
    );

    expect(phaseOfWorkflow(outcome)).toBe("idle");
    expect(noticeOfWorkflow(outcome)).toBe("expired");
  });

  test("manages SSE stream lifecycle, 3 s reconnect backoff, fatal disconnect, and Reset", async () => {
    let attempts = 0;
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const actor = yield* startHandoffConnectionMachine().pipe(Scope.provide(scope));
        expect(connectionPhaseOf(actor.state())).toBe("disconnected");

        actor.send.ConnectionStarted({ proof: "p1" });
        yield* actor.until((state) => state._tag === "reconnecting");
        expect(connectionPhaseOf(actor.state())).toBe("reconnecting");
        expect(attempts).toBe(1);

        yield* TestClock.adjust(`${HANDOFF_SSE_RECONNECT_MS} millis`);
        yield* actor.until((state) => state._tag === "disconnected");
        expect(connectionPhaseOf(actor.state())).toBe("disconnected");
        expect(attempts).toBe(2);

        actor.send.ConnectionStarted({ proof: "p2" });
        yield* TestClock.adjust("1 millis");
        expect(connectionPhaseOf(actor.state())).toBe("connected");

        actor.send.Reset();
        const afterReset = actor.state();
        yield* Scope.close(scope, Exit.void);
        return afterReset;
      }).pipe(
        Effect.provideService(
          HandoffEffects,
          makeMockEffects({
            runEventStream: () => {
              attempts += 1;
              if (attempts === 1) return Effect.fail(new HandoffStreamError({ fatal: false }));
              if (attempts === 2) return Effect.fail(new HandoffStreamError({ fatal: true }));
              return Effect.never;
            },
          }),
        ),
        Effect.provide(TestClock.layer()),
      ),
    );

    expect(connectionPhaseOf(outcome)).toBe("disconnected");
  });
});
