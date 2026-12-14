import { Effect } from "effect";
import { check } from "sigil/test";
import { describe, expect, test } from "vitest";
import {
  lifecyclePlayingOf,
  lifecycleStatusOf,
  PlayerLifecycleMachine,
  startPlayerLifecycleMachine,
} from "./player-lifecycle-machine.ts";

describe("PlayerLifecycleMachine (sigil/machine)", () => {
  test("passes sigil property check", async () => {
    await Effect.runPromise(
      check(
        PlayerLifecycleMachine,
        (state) => (state._tag !== "idle" && state._tag !== "error") || state.playing === false,
        {
          runs: 25,
          maxLength: 12,
        },
      ),
    );
  });

  test("walks idle -> loading -> ready -> playing -> buffering -> paused -> error -> idle", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const actor = yield* startPlayerLifecycleMachine();
          expect(lifecycleStatusOf(actor.state())).toBe("idle");
          expect(lifecyclePlayingOf(actor.state())).toBe(false);

          actor.send.LoadStarted();
          expect(lifecycleStatusOf(actor.state())).toBe("loading");
          expect(lifecyclePlayingOf(actor.state())).toBe(false);

          actor.send.PlaybackStarted();
          expect(lifecycleStatusOf(actor.state())).toBe("loading");
          expect(lifecyclePlayingOf(actor.state())).toBe(true);

          actor.send.BecameReady();
          expect(lifecycleStatusOf(actor.state())).toBe("ready");
          expect(lifecyclePlayingOf(actor.state())).toBe(true);

          actor.send.LoadStarted();
          expect(lifecycleStatusOf(actor.state())).toBe("loading");
          expect(lifecyclePlayingOf(actor.state())).toBe(true);

          actor.send.PlaybackPaused();
          expect(lifecycleStatusOf(actor.state())).toBe("loading");
          expect(lifecyclePlayingOf(actor.state())).toBe(false);

          actor.send.PlaybackFailed();
          expect(lifecycleStatusOf(actor.state())).toBe("error");
          expect(lifecyclePlayingOf(actor.state())).toBe(false);

          actor.send.Reset();
          expect(lifecycleStatusOf(actor.state())).toBe("idle");
          expect(lifecyclePlayingOf(actor.state())).toBe(false);
        }),
      ),
    );
  });
});
