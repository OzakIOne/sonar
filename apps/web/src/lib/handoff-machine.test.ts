import { Machine } from "@typeonce/effect-machine";
import { MachineTest } from "@typeonce/effect-machine/testing";
import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vitest";
import {
  connectionPhaseOfSnapshot,
  HANDOFF_POLL_INTERVAL_MS,
  HANDOFF_SSE_RECONNECT_MS,
  HandoffEffects,
  HandoffEvents,
  HandoffMachine,
  HandoffStreamError,
  noticeOfSnapshot,
  phaseOfSnapshot,
  startHandoffMachine,
  type HandoffEffectsShape,
} from "./handoff-machine.ts";

const makeMockEffects = (overrides?: Partial<HandoffEffectsShape>): HandoffEffectsShape => ({
  runEventStream: () => Effect.never,
  pollSourceOffer: () => Effect.void,
  pollDestinationClaim: () => Effect.void,
  ...overrides,
});

describe("HandoffMachine (S17-002)", () => {
  test("passes MachineTest.check topology, determinism, and outcome verification", async () => {
    const report = await Effect.runPromise(
      MachineTest.check(HandoffMachine, {
        outcomes: {
          sseEvents: {
            done: [undefined],
            failure: [
              new HandoffStreamError({ fatal: false }),
              new HandoffStreamError({ fatal: true }),
            ],
          },
        },
      }),
    );
    expect(report.ok, MachineTest.formatCheckReport(report)).toBe(true);
  });

  test("rejects ConfirmStarted from idle and ClaimStarted from remote without state change", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const ref = yield* startHandoffMachine();
          expect(phaseOfSnapshot(yield* ref.state)).toBe("idle");

          yield* ref.send(HandoffEvents.ConfirmStarted({ offerId: "o1", requestId: "r1" }));
          expect(phaseOfSnapshot(yield* ref.state)).toBe("idle");

          yield* ref.send(HandoffEvents.OfferPublished({ offerId: "o1", expiresAfterMs: 30_000 }));
          expect(phaseOfSnapshot(yield* ref.state)).toBe("offering");

          yield* ref.send(HandoffEvents.ConfirmStarted({ offerId: "o1", requestId: "r1" }));
          expect(phaseOfSnapshot(yield* ref.state)).toBe("confirming");

          yield* ref.send(
            HandoffEvents.ConfirmSucceeded({ offerId: "o1", destinationName: "Phone" }),
          );
          expect(phaseOfSnapshot(yield* ref.state)).toBe("remote");

          yield* ref.send(HandoffEvents.ClaimStarted({ offerId: "o2" }));
          expect(phaseOfSnapshot(yield* ref.state)).toBe("remote");

          yield* ref.send(
            HandoffEvents.ConfirmSucceeded({ offerId: "o1", destinationName: "Phone" }),
          );
          expect(phaseOfSnapshot(yield* ref.state)).toBe("remote");
        }),
      ).pipe(Effect.provideService(HandoffEffects, makeMockEffects())),
    );
  });

  test("polls source offer every 1.5 s, expires offer via TestClock, and stops polling on exit", async () => {
    const polledOffers: Array<string> = [];
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const ref = yield* startHandoffMachine().pipe(Scope.provide(scope));
        yield* ref.send(HandoffEvents.OfferPublished({ offerId: "o1", expiresAfterMs: 4_500 }));
        expect(phaseOfSnapshot(yield* ref.state)).toBe("offering");

        yield* TestClock.adjust(`${HANDOFF_POLL_INTERVAL_MS} millis`);
        yield* TestClock.adjust(`${HANDOFF_POLL_INTERVAL_MS} millis`);
        expect(polledOffers).toEqual(["o1", "o1"]);
        expect(phaseOfSnapshot(yield* ref.state)).toBe("offering");

        yield* TestClock.adjust(`${HANDOFF_POLL_INTERVAL_MS} millis`);
        const afterExpiry = yield* ref.state;
        expect(phaseOfSnapshot(afterExpiry)).toBe("idle");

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

    expect(phaseOfSnapshot(outcome)).toBe("idle");
    expect(noticeOfSnapshot(outcome)).toBe("expired");
  });

  test("manages SSE stream lifecycle, 3 s reconnect backoff, fatal disconnect, and atomic Reset", async () => {
    let attempts = 0;
    let interrupted = 0;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const ref = yield* startHandoffMachine();
          expect(connectionPhaseOfSnapshot(yield* ref.state)).toBe("disconnected");

          yield* ref.send(HandoffEvents.ConnectionStarted({ proof: "p1" }));
          yield* Effect.yieldNow;
          expect(attempts).toBe(1);
          expect(connectionPhaseOfSnapshot(yield* ref.state)).toBe("reconnecting");

          yield* TestClock.adjust(`${HANDOFF_SSE_RECONNECT_MS - 1} millis`);
          expect(connectionPhaseOfSnapshot(yield* ref.state)).toBe("reconnecting");

          yield* TestClock.adjust("1 millis");
          expect(attempts).toBe(2);
          expect(connectionPhaseOfSnapshot(yield* ref.state)).toBe("connected");

          yield* ref.send(HandoffEvents.OfferPublished({ offerId: "o5", expiresAfterMs: 30_000 }));
          expect(phaseOfSnapshot(yield* ref.state)).toBe("offering");

          yield* ref.send(HandoffEvents.Reset());
          expect(connectionPhaseOfSnapshot(yield* ref.state)).toBe("disconnected");
          expect(phaseOfSnapshot(yield* ref.state)).toBe("idle");
          expect(interrupted).toBe(1);

          yield* ref.send(HandoffEvents.ConnectionStarted({ proof: "p-fatal" }));
          yield* Effect.yieldNow;
          expect(connectionPhaseOfSnapshot(yield* ref.state)).toBe("disconnected");
          const attemptsAfterFatal = attempts;
          yield* TestClock.adjust("10 seconds");
          expect(attempts).toBe(attemptsAfterFatal);
        }),
      ).pipe(
        Effect.provideService(
          HandoffEffects,
          makeMockEffects({
            runEventStream: (proof) => {
              attempts += 1;
              if (proof === "p-fatal") {
                return Effect.fail(new HandoffStreamError({ fatal: true }));
              }
              if (attempts === 1) {
                return Effect.fail(new HandoffStreamError({ fatal: false }));
              }
              return Effect.never.pipe(
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    interrupted += 1;
                  }),
                ),
              );
            },
          }),
        ),
        Effect.provide(TestClock.layer()),
      ),
    );
  });

  test("stops cleanly when the scope closes mid-claiming and rejects subsequent sends", async () => {
    const polledClaims: Array<string> = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const ref = yield* startHandoffMachine().pipe(Scope.provide(scope));
        yield* ref.send(HandoffEvents.ClaimStarted({ offerId: "o9" }));
        expect(phaseOfSnapshot(yield* ref.state)).toBe("claiming");

        yield* TestClock.adjust(`${HANDOFF_POLL_INTERVAL_MS} millis`);
        expect(polledClaims).toEqual(["o9"]);

        yield* Scope.close(scope, Exit.void);
        const exit = yield* Effect.exit(ref.send(HandoffEvents.ClaimGranted()));
        expect(Exit.isFailure(exit)).toBe(true);

        yield* TestClock.adjust("5 seconds");
        expect(polledClaims).toEqual(["o9"]);
      }).pipe(
        Effect.provideService(
          HandoffEffects,
          makeMockEffects({
            pollDestinationClaim: (offerId) =>
              Effect.sync(() => {
                polledClaims.push(offerId);
              }),
          }),
        ),
        Effect.provide(TestClock.layer()),
      ),
    );
  });

  test("validates ConfirmFailedTransient and ConfirmFailedTerminal branching", async () => {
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
        expect(phaseOfSnapshot(transient.next)).toBe("offering");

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
        expect(phaseOfSnapshot(terminal.next)).toBe("idle");
      }),
    );
  });
});
