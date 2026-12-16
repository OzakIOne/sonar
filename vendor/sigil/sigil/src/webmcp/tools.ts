import { Deferred, Effect, FiberSet, Result, Schema, type Scope } from "effect"
import { SIGIL_TOOL_REJECTED } from "../diagnostics/codes.ts"
import { diagnose } from "../diagnostics/index.ts"
import { redact } from "../log/redact.ts"
import { valueInfo } from "../machine/constructors.ts"
import type { Tagged } from "../machine/machine.ts"
import type { ToolsOptions } from "../machine/signal.ts"
import type {
  MachineClient,
  MachineLike,
  ModelContext,
  ToolResult,
} from "./service.ts"

/** A tool as sigil registers it: `execute` is an Effect. */
export interface Tool {
  readonly name: string
  readonly description: string
  readonly inputSchema?: object
  readonly annotations?: { readonly readOnlyHint?: boolean }
  readonly execute: (input: unknown) => Effect.Effect<ToolResult>
}

/** Where tools are registered: one per page. */
export interface Registry {
  /**
   * A tool-name prefix for `base` that no mounted machine holds: `base`,
   * then `base-2`, `base-3`… It is released when the Scope closes.
   */
  readonly claim: (base: string) => Effect.Effect<string, never, Scope.Scope>
  /**
   * Registers `tool` until the Scope closes. A call runs in the Scope: its
   * closing interrupts the call, which then fails.
   */
  readonly register: (tool: Tool) => Effect.Effect<void, never, Scope.Scope>
}

/** Tool names hold letters, digits, `_`, `-` and `.`, at most 128 of them. */
const toolName = (name: string) =>
  name.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 128)

export const success = (data: {
  readonly [key: string]: unknown
}): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
  structuredContent: data,
})

export const failure = (text: string): ToolResult => ({
  content: [{ type: "text", text }],
  isError: true,
})

/** A registry that registers tools on `modelContext`. */
export const makeRegistry = (modelContext: ModelContext): Registry => {
  const held = new Set<string>()
  return {
    claim: (base) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const clean = toolName(base).slice(0, 80) || "machine"
          let name = clean
          for (let n = 2; held.has(name); n++) name = `${clean}-${n}`
          held.add(name)
          return name
        }),
        (name) => Effect.sync(() => held.delete(name)),
      ),
    register: Effect.fnUntraced(function* (tool: Tool) {
      const signal = yield* Effect.abortSignal
      const runPromise = yield* FiberSet.makeRuntimePromise<
        never,
        ToolResult,
        never
      >()
      const name = toolName(tool.name)
      const registered = {
        name,
        description: tool.description,
        ...(tool.inputSchema === undefined
          ? {}
          : { inputSchema: tool.inputSchema }),
        ...(tool.annotations === undefined
          ? {}
          : { annotations: tool.annotations }),
        execute: (
          input: { readonly [key: string]: unknown },
          options?: { readonly signal?: AbortSignal },
        ) =>
          runPromise(
            tool.execute(input),
            options?.signal === undefined
              ? undefined
              : { signal: options.signal },
          ).catch(() =>
            failure(
              `${name} was cancelled, or its part of the page was removed.`,
            ),
          ),
      }
      yield* Effect.promise(() =>
        modelContext.registerTool(registered, { signal }).then(
          () => undefined,
          (cause: unknown) => ({ cause }),
        ),
      ).pipe(
        Effect.flatMap((rejected) =>
          rejected === undefined || signal.aborted
            ? Effect.void
            : diagnose(SIGIL_TOOL_REJECTED, {
                where: name,
                cause: rejected.cause,
              }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )
    }),
  }
}

/**
 * A tool's input: the JSON Schema of `schema`'s JSON form, and a decoder of
 * that form that rejects unknown keys, failing with the Schema's message.
 */
export const inputCodec = <A>(schema: Schema.Codec<A, unknown>) => {
  const document = Schema.toJsonSchemaDocument(schema, {
    onExcessProperty: "error",
  })
  const decode = Schema.decodeUnknownResult(Schema.toCodecJson(schema), {
    onExcessProperty: "error",
  })
  return {
    jsonSchema:
      Object.keys(document.definitions).length === 0
        ? document.schema
        : { ...document.schema, $defs: document.definitions },
    decode: (input: unknown): Result.Result<A, string> =>
      Result.mapError(decode(input), (error) => error.message),
  }
}

type Codec = ReturnType<typeof inputCodec<object>>
type Fields = { readonly [key: string]: Schema.Top }

const fieldsCodec = (fields: Fields): Codec =>
  inputCodec(Schema.Struct(fields) as unknown as Schema.Codec<object, unknown>)

interface Compiled {
  readonly encodeState: (state: unknown) => Result.Result<unknown, string>
  readonly events: ReadonlyArray<{
    readonly tag: string
    readonly codec: Codec
    readonly make: (fields: object) => Tagged
  }>
  readonly run: Codec | "void" | undefined
}

/**
 * The JSON form `JSON.stringify` gives, for state the Schema cannot encode
 * as JSON: a task's `result` or `error` declared without a Schema.
 */
const plainJson = (
  value: unknown,
  message: string,
): Result.Result<unknown, string> => {
  try {
    return Result.succeed(JSON.parse(JSON.stringify(value)) as unknown)
  } catch {
    return Result.fail(message)
  }
}

/** The Schemas of a machine's tools, made once per machine. */
const compiled = new WeakMap<object, Compiled>()

const compile = (machine: MachineLike): Compiled => {
  const known = compiled.get(machine)
  if (known !== undefined) return known
  const variants = machine.eventSchema.variants as {
    readonly [tag: string]: { readonly fields: Fields }
  }
  const constructors = machine.eventSchema as unknown as {
    readonly [tag: string]: unknown
  }
  const encode = Schema.encodeUnknownResult(
    Schema.toCodecJson(machine.stateSchema as Schema.Codec<unknown, unknown>),
  )
  const runInput = valueInfo(machine)?.working
    ? variants["$run"]!.fields["input"]!
    : undefined
  const out: Compiled = {
    encodeState: (state) =>
      Result.orElse(encode(redact(state)), (error) =>
        plainJson(redact(state), error.message),
      ),
    events: Object.keys(variants)
      .filter((tag) => !tag.startsWith("$"))
      .map((tag) => {
        const { _tag, ...fields } = variants[tag]!.fields
        const make = constructors[tag]
        return {
          tag,
          codec: fieldsCodec(fields),
          make:
            typeof make === "function"
              ? (make as (fields: object) => Tagged)
              : () => make as Tagged,
        }
      }),
    run:
      runInput === undefined
        ? undefined
        : runInput.ast._tag === "Void" || runInput.ast._tag === "Undefined"
          ? "void"
          : inputCodec(runInput as Schema.Codec<object, unknown>),
  }
  compiled.set(machine, out)
  return out
}

/**
 * Registers the tools of a mounted machine until the Scope closes: one per
 * event (`<name>.<Event>`, its input the event's fields), `<name>.run` for a
 * value machine with a task, and `<name>.state`. Events whose tag starts with
 * `$` are the machine's own and get none. An event tool returns the next
 * state, or fails when the event changed nothing; `run` waits for the task
 * and returns the state it ended in.
 */
export const machineTools = Effect.fnUntraced(function* (
  mcp: Registry,
  machine: MachineLike,
  actor: MachineClient,
  name: string,
  options: ToolsOptions | false | undefined,
) {
  if (options === false) return
  const base = yield* mcp.claim(name)
  const { encodeState, events, run } = compile(machine)
  const about = (own: string | undefined, fallback: string) =>
    [options?.description, own ?? fallback]
      .filter((part) => part !== undefined)
      .join(" ")
  /** The state, encoded. */
  const snapshot = (): ToolResult =>
    Result.match(encodeState(actor.getSnapshot()), {
      onSuccess: (state) => success({ state }),
      onFailure: failure,
    })
  const invalid = (tool: string) => (message: string) =>
    Effect.succeed(failure(`Invalid input for ${tool}: ${message}`))
  for (const event of events) {
    const own = options?.events?.[event.tag]
    if (own === false) continue
    const tool = `${base}.${event.tag}`
    yield* mcp.register({
      name: tool,
      description: about(own, `Sends ${event.tag} to ${base}.`),
      inputSchema: event.codec.jsonSchema,
      execute: (input) =>
        Result.match(event.codec.decode(input), {
          onFailure: invalid(tool),
          onSuccess: (fields) =>
            Effect.sync(() => {
              const before = actor.getSnapshot()
              actor.send(event.make(fields))
              return actor.getSnapshot() === before
                ? failure(
                    `${event.tag} changed nothing: ${base} is ${before._tag}.`,
                  )
                : snapshot()
            }),
        }),
    })
  }
  if (run !== undefined && options?.run !== false) {
    const tool = `${base}.run`
    const send = (event: Tagged & { readonly input: unknown }) =>
      actor.send(event)
    const start = (input: unknown) =>
      Effect.suspend(() => {
        const state = actor.getSnapshot()
        const ended = Deferred.makeUnsafe<ToolResult>()
        const unsubscribe = actor.subscribe((next) => {
          if (next._tag !== "Running")
            Deferred.doneUnsafe(ended, Effect.sync(snapshot))
        })
        send({ _tag: "$run", input })
        if (actor.getSnapshot() === state) {
          unsubscribe()
          return Effect.succeed(
            failure(`run changed nothing: ${base} is ${state._tag}.`),
          )
        }
        return Deferred.await(ended).pipe(
          Effect.ensuring(Effect.sync(unsubscribe)),
        )
      })
    yield* mcp.register({
      name: tool,
      description: about(
        options?.run,
        `Runs the task of ${base} and returns the state it ends in: Done with its result, or Failed with its error.`,
      ),
      ...(run === "void" ? {} : { inputSchema: run.jsonSchema }),
      execute: (input) =>
        run === "void"
          ? start(undefined)
          : Result.match(run.decode(input), {
              onFailure: invalid(tool),
              onSuccess: start,
            }),
    })
  }
  yield* mcp.register({
    name: `${base}.state`,
    description: about(undefined, `Reads the state of ${base}.`),
    annotations: { readOnlyHint: true },
    execute: () => Effect.sync(snapshot),
  })
})
