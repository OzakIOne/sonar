import { gzipSync } from "node:zlib"
import { sigil } from "@sigil/vite"
import { build, type Rolldown } from "vite"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { expect } from "vitest"

/**
 * The smallest app: a counter whose count is a machine's state, read with
 * `select`, rendered with `render`. Machines bring Effect and Schema; sigil
 * defines and runs them itself (machine/definition.ts, machine/actor.ts).
 * Measured 2026-12-14: 43,357 B gzip, after features read by name from the
 * services (+776 B: the log, the replay and WebMCP compose in any order),
 * `handle.until` (+80 B) and `.each` (+347 B); 42,154 B before them, 44,358 B
 * on 2026-12-13, 65,600 B while effect-machine's runtime came along with
 * `Machine.make`. The budget is that +3%.
 */
const budget = 44_658

it.live(
  "a machine counter stays within its size budget",
  () =>
    Effect.gen(function* () {
      const entry = new URL(
        "../../../bench/vs/counter.sigil.ts",
        import.meta.url,
      )
      const result = (yield* Effect.promise(() =>
        build({
          configFile: false,
          logLevel: "silent",
          plugins: [sigil()],
          build: {
            write: false,
            minify: true,
            rolldownOptions: { input: entry.pathname },
          },
        }),
      )) as Rolldown.RolldownOutput
      const code = result.output
        .map((chunk) => ("code" in chunk ? chunk.code : ""))
        .join("")
      expect(gzipSync(code).length).toBeLessThan(budget)
    }),
  30_000,
)
