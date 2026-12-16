import { Console, Effect } from "effect"
import { Atom, AtomRegistry } from "effect/reactivity"
import { batch, computed, owner, signal, watch } from "../src/signal/core.ts"

const print = (line: string) => Effect.runSync(Console.log(line))

const N = 10_000
const WRITES = 1_000

const time = (label: string, run: () => void) => {
  for (let i = 0; i < 5; i++) run()
  const samples: Array<number> = []
  for (let i = 0; i < 25; i++) {
    const start = performance.now()
    run()
    samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  print(`${label.padEnd(52)} median ${samples[12]!.toFixed(2)} ms`)
}

const sigilGraph = (batched: boolean) => () =>
  owner((dispose) => {
    const sources = Array.from({ length: N }, (_, i) => signal(i))
    const derived = sources.map((s) => computed(() => s() * 2))
    let sink = 0
    for (const d of derived) watch(() => void (sink += d()))
    const write = () => {
      for (let i = 0; i < WRITES; i++) sources[i]!.set(-i)
    }
    if (batched) batch(write)
    else write()
    dispose()
  })

print(
  `${N} sources -> ${N} derived -> ${N} watchers, then ${WRITES} writes, build to teardown`,
)
time("sigil signals", sigilGraph(false))
time("sigil signals, writes batched", sigilGraph(true))
time("effect Atom + AtomRegistry", () => {
  const registry = AtomRegistry.make()
  const sources = Array.from({ length: N }, (_, i) => Atom.make(i))
  const derived = sources.map((s) => Atom.make((get) => get(s) * 2))
  let sink = 0
  const offs = derived.map((d) =>
    registry.subscribe(d, (v) => void (sink += v), { immediate: true }),
  )
  for (let i = 0; i < WRITES; i++) registry.set(sources[i]!, -i)
  for (const off of offs) off()
  registry.dispose()
})

print(
  `\ndiamond a -> (b, c) -> d, ${WRITES} writes: recomputes of d and inconsistent reads`,
)
{
  let runs = 0
  let glitches = 0
  owner((dispose) => {
    const a = signal(0)
    const b = computed(() => a() + 1)
    const c = computed(() => a() * 2)
    const d = computed(() => {
      runs++
      if (b() - 1 !== c() / 2) glitches++
      return b() + c()
    })
    watch(() => void d())
    for (let i = 0; i < WRITES; i++) a.set(i + 1)
    dispose()
  })
  print(`${"sigil signals".padEnd(52)} d ran ${runs}x, glitches ${glitches}`)
}
{
  let runs = 0
  let glitches = 0
  const registry = AtomRegistry.make()
  const a = Atom.make(0)
  const b = Atom.make((get) => get(a) + 1)
  const c = Atom.make((get) => get(a) * 2)
  const d = Atom.make((get) => {
    runs++
    if (get(b) - 1 !== get(c) / 2) glitches++
    return get(b) + get(c)
  })
  const off = registry.subscribe(d, () => {}, { immediate: true })
  for (let i = 0; i < WRITES; i++) registry.set(a, i + 1)
  off()
  print(
    `${"effect Atom (no Atom.batch)".padEnd(52)} d ran ${runs}x, glitches ${glitches}`,
  )
}
