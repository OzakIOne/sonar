import { MachineTest } from "@typeonce/effect-machine/testing";
import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vitest";
import {
  AUDIO_STALL_TIMEOUT_MS,
  ConnectivityEvents,
  ConnectivityMachine,
  startConnectivityMachine,
} from "./connectivity-machine.ts";

describe("ConnectivityMachine (S17-004)", () => {
  test("passes MachineTest.check topology, determinism, and timer verification", async () => {
    const report = await Effect.runPromise(MachineTest.check(ConnectivityMachine));
    expect(report.ok, MachineTest.formatCheckReport(report)).toBe(true);
  });

  test("detects captive-portal stall after 3 seconds via Effect TestClock and cancels on progress", async () => {
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const ref = yield* startConnectivityMachine().pipe(Scope.provide(scope));

        yield* ref.send(
          ConnectivityEvents.AudioStallStarted({ stallTimeoutMs: AUDIO_STALL_TIMEOUT_MS }),
        );
        yield* TestClock.adjust("1500 millis");
        expect((yield* ref.state).state.path).toBe("stalling");

        yield* ref.send(ConnectivityEvents.AudioProgress());
        expect((yield* ref.state).state.path).toBe("online");
        yield* TestClock.adjust("5 seconds");
        expect((yield* ref.state).state.path).toBe("online");

        yield* ref.send(
          ConnectivityEvents.AudioStallStarted({ stallTimeoutMs: AUDIO_STALL_TIMEOUT_MS }),
        );
        yield* TestClock.adjust("2999 millis");
        expect((yield* ref.state).state.path).toBe("stalling");

        yield* TestClock.adjust("1 millis");
        const offlineState = (yield* ref.state).state;

        yield* Scope.close(scope, Exit.void);
        const afterClose = yield* Effect.exit(ref.send(ConnectivityEvents.NetworkOnline()));
        expect(Exit.isFailure(afterClose)).toBe(true);
        return offlineState;
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(outcome.path).toBe("offline");
    if (outcome.path === "offline") {
      expect(outcome.value.reason).toBe("audio");
      expect(outcome.value.epoch).toBe(2);
    }
  });

  test("models local failover, paused fallback, temporary loop, and online recovery transitions", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const ref = yield* startConnectivityMachine();
          expect((yield* ref.state).state.path).toBe("online");

          yield* ref.send(ConnectivityEvents.FailoverLooping());
          expect((yield* ref.state).state.path).toBe("online");

          yield* ref.send(ConnectivityEvents.NetworkOffline());
          const offline = (yield* ref.state).state;
          expect(offline.path).toBe("offline");
          if (offline.path === "offline") {
            expect(offline.value.mode).toBe("none");
            expect(offline.value.epoch).toBe(2);
          }

          yield* ref.send(ConnectivityEvents.FailoverLocal());
          const local = (yield* ref.state).state;
          if (local.path === "offline") {
            expect(local.value.mode).toBe("local");
          }

          yield* ref.send(ConnectivityEvents.FailoverPaused());
          const paused = (yield* ref.state).state;
          if (paused.path === "offline") {
            expect(paused.value.mode).toBe("paused");
          }

          yield* ref.send(ConnectivityEvents.FailoverLooping());
          const looping = (yield* ref.state).state;
          if (looping.path === "offline") {
            expect(looping.value.mode).toBe("looping");
            expect(looping.value.epoch).toBe(2);
          }

          yield* ref.send(ConnectivityEvents.NetworkOnline());
          const recovered = (yield* ref.state).state;
          expect(recovered.path).toBe("online");
          if (recovered.path === "online") {
            expect(recovered.value.epoch).toBe(3);
          }
        }),
      ),
    );
  });
});
