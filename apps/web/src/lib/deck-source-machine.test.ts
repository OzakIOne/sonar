import { Effect } from "effect";
import { check } from "sigil/test";
import { describe, expect, test } from "vitest";
import { DeckSourceMachine, startDeckSourceMachine } from "./deck-source-machine.ts";

describe("DeckSourceMachine", () => {
  test("passes the sigil property check", async () => {
    await Effect.runPromise(
      check(
        DeckSourceMachine,
        (state) => ["settled", "awaiting", "resolving"].includes(state._tag),
        { runs: 25, maxLength: 12 },
      ),
    );
  });

  test("holds exactly one source phase at a time", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const actor = yield* startDeckSourceMachine();
          expect(actor.state()._tag).toBe("settled");
          actor.send.SourceDropped();
          expect(actor.state()._tag).toBe("awaiting");
          actor.send.ResolveStarted();
          expect(actor.state()._tag).toBe("resolving");
          actor.send.SourceDropped();
          expect(actor.state()._tag).toBe("awaiting");
          actor.send.Settled();
          expect(actor.state()._tag).toBe("settled");
        }),
      ),
    );
  });
});
