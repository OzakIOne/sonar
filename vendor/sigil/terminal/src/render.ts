import { Effect, Queue, type Scope, Stream } from "effect"
import {
  type Child,
  HostEffects,
  type KeyPress,
  type ServiceFreeChild,
  type ServicesOf,
} from "sigil/render"
import { type HostNode, mount } from "sigil/host"
import { makeRoot, type TreeFragment } from "sigil/host"
import { terminalHost } from "./host.ts"
import { paint } from "./paint.ts"

/** What the renderer needs from `process.stdout`; a test passes a recorder. */
export interface TerminalOutput {
  readonly columns?: number | undefined
  readonly rows?: number | undefined
  write(chunk: string): unknown
  on?(event: "resize", listener: () => void): unknown
  off?(event: "resize", listener: () => void): unknown
}

/** What the renderer needs from `process.stdin`. */
export interface TerminalInput {
  readonly isTTY?: boolean | undefined
  setRawMode?(raw: boolean): unknown
  on(event: "data", listener: (chunk: { toString(): string }) => void): unknown
  off(event: "data", listener: (chunk: { toString(): string }) => void): unknown
  resume(): unknown
  pause(): unknown
}

const sequences: ReadonlyArray<readonly [string, string]> = [
  ["\x1b[Z", "Shift+Tab"],
  ["\x1b[A", "ArrowUp"],
  ["\x1b[B", "ArrowDown"],
  ["\x1b[C", "ArrowRight"],
  ["\x1b[D", "ArrowLeft"],
  ["\x1b[H", "Home"],
  ["\x1b[F", "End"],
  ["\x1b[1~", "Home"],
  ["\x1b[4~", "End"],
  ["\x1b[3~", "Delete"],
  ["\r", "Enter"],
  ["\n", "Enter"],
  ["\t", "Tab"],
  ["\x7f", "Backspace"],
  ["\x1b", "Escape"],
]

/** Splits raw stdin bytes into key presses (several arrive at once when pasting). */
export const parseKeys = (input: string): Array<KeyPress> => {
  const keys: Array<KeyPress> = []
  let rest = input
  while (rest.length > 0) {
    const match = sequences.find(([seq]) => rest.startsWith(seq))
    if (match !== undefined) {
      keys.push(
        match[1] === "Shift+Tab"
          ? { key: "Tab", shift: true, ctrl: false }
          : { key: match[1], shift: false, ctrl: false },
      )
      rest = rest.slice(match[0].length)
      continue
    }
    const code = rest.charCodeAt(0)
    keys.push(
      code >= 1 && code <= 26
        ? { key: String.fromCharCode(code + 96), shift: false, ctrl: true }
        : {
            key: rest[0]!,
            shift: rest[0] !== rest[0]!.toLowerCase(),
            ctrl: false,
          },
    )
    rest = rest.slice(1)
  }
  return keys
}

/**
 * Key presses from `stdin` while the stream runs. Each run adds its own
 * listener, so a view and the program can both follow the keys.
 */
export const readKeys = (stdin: TerminalInput): Stream.Stream<KeyPress> =>
  Stream.callback<KeyPress>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listener = (chunk: { toString(): string }) => {
          for (const key of parseKeys(chunk.toString()))
            Queue.offerUnsafe(queue, key)
        }
        stdin.on("data", listener)
        return listener
      }),
      (listener) => Effect.sync(() => stdin.off("data", listener)),
    ),
  )

export interface Terminal {
  /** The current frame without styles, for tests. */
  readonly frame: () => Array<string>
  readonly root: TreeFragment
  /** Dispatches a key press as if typed (stdin's keys go through it too). */
  readonly press: (key: KeyPress) => void
  /** The id of the focused element. */
  readonly focused: () => string | undefined
}

/**
 * Renders `child` to a terminal for the lifetime of the Scope: alternate
 * screen, hidden cursor and raw input, all restored by the finalizer. Tree
 * mutations are coalesced into one repaint per scheduler tick, and only
 * changed lines are rewritten. Effects started by views run with the
 * services of the calling Effect. Raw mode is on while the scope is open;
 * views and the program read keys with `readKeys(stdin)`.
 *
 * Bindings become terminal props (`normalize` in `./host.ts`), and machines
 * run with the terminal's `HostEffects`: the host keeps which element has
 * focus (painted underlined), starting at the first Tab stop. Each key from
 * stdin (or `press`) goes to the focused element's `onKey` and up its
 * ancestors, then to the machines' key listeners; when no `onKey` used it,
 * Tab and Shift+Tab move focus (inside the innermost focus trap) and Enter
 * or Space presses the focused element.
 */
export const renderTerminal: <C extends Child>(
  child: C,
  options: {
    readonly stdout: TerminalOutput
    readonly stdin?: TerminalInput | undefined
    readonly width?: number | undefined
  },
) => Effect.Effect<Terminal, never, Scope.Scope | ServicesOf<C>> =
  Effect.fnUntraced(function* (
    child: Child,
    options: {
      readonly stdout: TerminalOutput
      readonly stdin?: TerminalInput | undefined
      readonly width?: number | undefined
    },
  ) {
    const { stdout, stdin } = options
    const width = () => options.width ?? stdout.columns ?? 80
    const dirty = yield* Queue.sliding<void>(1)
    let previous: ReadonlyArray<string> = []
    const resize = () => {
      previous = []
      stdout.write("\x1b[2J")
      Queue.offerUnsafe(dirty, undefined)
    }
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        stdout.write("\x1b[?1049h\x1b[?25l\x1b[2J")
        stdout.on?.("resize", resize)
        if (stdin?.isTTY === true) stdin.setRawMode?.(true)
        stdin?.resume()
      }),
      () =>
        Effect.sync(() => {
          stdout.off?.("resize", resize)
          if (stdin?.isTTY === true) stdin.setRawMode?.(false)
          stdin?.pause()
          stdout.write("\x1b[0m\x1b[?25h\x1b[?1049l")
        }),
    )
    const root = makeRoot()
    const terminal = terminalHost(root, () =>
      Queue.offerUnsafe(dirty, undefined),
    )
    // The services `child` needs are the caller's (the signature requires them).
    yield* mount(
      terminal.host,
      child as ServiceFreeChild,
      root as unknown as HostNode,
    ).pipe(Effect.provideService(HostEffects, terminal.effects))
    terminal.focusStart()
    if (stdin !== undefined)
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const listener = (chunk: { toString(): string }) => {
            for (const key of parseKeys(chunk.toString())) terminal.press(key)
          }
          stdin.on("data", listener)
          return listener
        }),
        (listener) => Effect.sync(() => stdin.off("data", listener)),
      )
    const draw = () => {
      const lines = paint(root, width()).slice(
        0,
        stdout.rows ?? Number.POSITIVE_INFINITY,
      )
      let out = ""
      lines.forEach((line, i) => {
        if (line !== previous[i]) out += `\x1b[${i + 1};1H${line}\x1b[K`
      })
      if (lines.length < previous.length)
        out += `\x1b[${lines.length + 1};1H\x1b[J`
      previous = lines
      if (out !== "") stdout.write(out)
    }
    draw()
    yield* Queue.take(dirty).pipe(
      Effect.andThen(Effect.sync(draw)),
      Effect.forever,
      Effect.forkScoped,
    )
    return {
      frame: () => paint(root, width(), { ansi: false }),
      root,
      press: terminal.press,
      focused: terminal.focused,
    } satisfies Terminal
  })
