import { Effect, Exit, Scope } from "effect";
import { TestClock } from "effect/testing";
import { describe, expect, test } from "vitest";
import {
  AUDIO_STALL_TIMEOUT_MS,
  ConnectivityEvents,
  initialConnectivitySnapshot,
  startConnectivityMachine,
  transitionConnectivity,
} from "./connectivity-machine.ts";

describe("ConnectivityMachine (S17-004)", () => {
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

  test("models local failover, paused fallback, temporary loop, and online recovery transitions", () => {
    const online = initialConnectivitySnapshot(true);
    expect(online.state.path).toBe("online");

    const rejectedWhileOnline = transitionConnectivity(
      online,
      ConnectivityEvents.FailoverLooping(),
    );
    expect(rejectedWhileOnline.changed).toBe(false);

    const offline = transitionConnectivity(online, ConnectivityEvents.NetworkOffline());
    expect(offline.next.state.path).toBe("offline");
    if (offline.next.state.path === "offline") {
      expect(offline.next.state.value.mode).toBe("none");
      expect(offline.next.state.value.epoch).toBe(2);
    }

    const local = transitionConnectivity(offline.next, ConnectivityEvents.FailoverLocal());
    expect(local.next.state.path).toBe("offline");
    if (local.next.state.path === "offline") {
      expect(local.next.state.value.mode).toBe("local");
    }

    const paused = transitionConnectivity(offline.next, ConnectivityEvents.FailoverPaused());
    if (paused.next.state.path === "offline") {
      expect(paused.next.state.value.mode).toBe("paused");
    }

    const looping = transitionConnectivity(local.next, ConnectivityEvents.FailoverLooping());
    if (looping.next.state.path === "offline") {
      expect(looping.next.state.value.mode).toBe("looping");
      expect(looping.next.state.value.epoch).toBe(2);
    }

    const recovered = transitionConnectivity(looping.next, ConnectivityEvents.NetworkOnline());
    expect(recovered.next.state.path).toBe("online");
    if (recovered.next.state.path === "online") {
      expect(recovered.next.state.value.epoch).toBe(3);
    }
  });
});
