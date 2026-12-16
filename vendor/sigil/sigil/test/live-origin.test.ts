// @vitest-environment node
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { vi } from "vitest"

// Cloudflare Workers refuse random values in a module's global scope (issue #1):
// loading the server's modules must generate none; the page id comes on first use.
describe("origin", () => {
  it.effect(
    "importing sigil/server, sigil/fn and sigil/live generates no random value",
    () =>
      Effect.gen(function* () {
        vi.resetModules()
        const bytes = vi.spyOn(globalThis.crypto, "getRandomValues")
        const uuid = vi.spyOn(globalThis.crypto, "randomUUID")
        const math = vi.spyOn(Math, "random")
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => vi.restoreAllMocks()),
        )
        yield* Effect.promise(() => import("sigil/server"))
        yield* Effect.promise(() => import("sigil/fn"))
        const live = yield* Effect.promise(() => import("sigil/live"))
        expect(bytes).not.toHaveBeenCalled()
        expect(uuid).not.toHaveBeenCalled()
        expect(math).not.toHaveBeenCalled()

        const first = live.origin()
        expect(first).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        )
        expect(live.origin()).toBe(first)
        expect(bytes).toHaveBeenCalledOnce()
      }).pipe(Effect.scoped),
  )
})
