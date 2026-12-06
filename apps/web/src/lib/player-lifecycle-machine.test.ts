import { MachineTest } from "@typeonce/effect-machine/testing";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import {
  PlayerLifecycleEvents,
  PlayerLifecycleMachine,
  lifecyclePlayingOf,
  lifecycleStatusOf,
  startPlayerLifecycleMachine,
} from "./player-lifecycle-machine.ts";

describe("PlayerLifecycleMachine", () => {
  test("passes MachineTest.check topology and determinism verification", async () => {
    const report = await Effect.runPromise(MachineTest.check(PlayerLifecycleMachine));
    expect(report.ok, MachineTest.formatCheckReport(report)).toBe(true);
  });

  test("walks idle -> loading -> ready -> playing -> buffering -> paused -> error -> idle", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const ref = yield* startPlayerLifecycleMachine();
          expect(lifecycleStatusOf(yield* ref.state)).toBe("idle");
          expect(lifecyclePlayingOf(yield* ref.state)).toBe(false);

          yield* ref.send(PlayerLifecycleEvents.LoadStarted());
          expect(lifecycleStatusOf(yield* ref.state)).toBe("loading");
          expect(lifecyclePlayingOf(yield* ref.state)).toBe(false);

          yield* ref.send(PlayerLifecycleEvents.PlaybackStarted());
          expect(lifecycleStatusOf(yield* ref.state)).toBe("loading");
          expect(lifecyclePlayingOf(yield* ref.state)).toBe(true);

          yield* ref.send(PlayerLifecycleEvents.BecameReady());
          expect(lifecycleStatusOf(yield* ref.state)).toBe("ready");
          expect(lifecyclePlayingOf(yield* ref.state)).toBe(true);

          yield* ref.send(PlayerLifecycleEvents.LoadStarted());
          expect(lifecycleStatusOf(yield* ref.state)).toBe("loading");
          expect(lifecyclePlayingOf(yield* ref.state)).toBe(true);

          yield* ref.send(PlayerLifecycleEvents.PlaybackPaused());
          expect(lifecycleStatusOf(yield* ref.state)).toBe("loading");
          expect(lifecyclePlayingOf(yield* ref.state)).toBe(false);

          yield* ref.send(PlayerLifecycleEvents.PlaybackFailed());
          expect(lifecycleStatusOf(yield* ref.state)).toBe("error");
          expect(lifecyclePlayingOf(yield* ref.state)).toBe(false);

          yield* ref.send(PlayerLifecycleEvents.Reset());
          expect(lifecycleStatusOf(yield* ref.state)).toBe("idle");
          expect(lifecyclePlayingOf(yield* ref.state)).toBe(false);
        }),
      ),
    );
  });
});
