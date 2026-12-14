import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";
import { check } from "sigil/test";
import { describe, expect, test } from "vitest";
import {
  AUDIO_STALL_TIMEOUT_MS,
  ConnectivityMachine,
  startConnectivityMachine,
} from "./connectivity-machine.ts";

describe("ConnectivityMachine (sigil/machine)", () => {
  test("passes sigil property check", async () => {
    await Effect.runPromise(
      check(ConnectivityMachine, (state) => state.epoch >= 1, {
        runs: 25,
        maxLength: 12,
      }),
    );
  });

  test("detects captive-portal stall after 3 seconds via Effect TestClock and cancels on progress", async () => {
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const actor = yield* startConnectivityMachine().pipe(Scope.provide(scope));

        actor.send.AudioStallStarted({ stallTimeoutMs: AUDIO_STALL_TIMEOUT_MS });
        yield* TestClock.adjust("1500 millis");
        expect(actor.state()._tag).toBe("stalling");

        actor.send.AudioProgress();
        expect(actor.state()._tag).toBe("online");
        yield* TestClock.adjust("5 seconds");
        expect(actor.state()._tag).toBe("online");

        actor.send.AudioStallStarted({ stallTimeoutMs: AUDIO_STALL_TIMEOUT_MS });
        yield* TestClock.adjust("2999 millis");
        expect(actor.state()._tag).toBe("stalling");

        yield* TestClock.adjust("1 millis");
        const offlineState = actor.state();

        yield* Scope.close(scope, Exit.void);
        actor.send.NetworkOnline();
        expect(actor.state()._tag).toBe("offline");
        return offlineState;
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(outcome._tag).toBe("offline");
    if (outcome._tag === "offline") {
      expect(outcome.reason).toBe("audio");
      expect(outcome.epoch).toBe(2);
    }
  });

  test("models local failover, paused fallback, temporary loop, and online recovery transitions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const actor = yield* startConnectivityMachine();
          expect(actor.state()._tag).toBe("online");

          actor.send.FailoverLooping();
          expect(actor.state()._tag).toBe("online");

          actor.send.NetworkOffline();
          const offline = actor.state();
          expect(offline._tag).toBe("offline");
          if (offline._tag === "offline") {
            expect(offline.mode).toBe("none");
            expect(offline.epoch).toBe(2);
          }

          actor.send.FailoverLocal();
          const local = actor.state();
          if (local._tag === "offline") {
            expect(local.mode).toBe("local");
          }

          actor.send.FailoverPaused();
          const paused = actor.state();
          if (paused._tag === "offline") {
            expect(paused.mode).toBe("paused");
          }

          actor.send.FailoverLooping();
          const looping = actor.state();
          if (looping._tag === "offline") {
            expect(looping.mode).toBe("looping");
            expect(looping.epoch).toBe(2);
          }

          actor.send.NetworkOnline();
          const recovered = actor.state();
          expect(recovered._tag).toBe("online");
          if (recovered._tag === "online") {
            expect(recovered.epoch).toBe(3);
          }
        }),
      ),
    );
  });
});
