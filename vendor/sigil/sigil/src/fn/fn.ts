import {
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Schema,
  SchemaAST,
  Scope,
} from "effect"
import {
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
  UrlParams,
} from "effect/http"
import { Reactivity } from "effect/reactivity"
import {
  Rpc,
  RpcClient,
  RpcClientError,
  RpcGroup,
  RpcSerialization,
} from "effect/rpc"
import { origin, originHeader } from "../live/live.ts"
import { Router, RouterState } from "../router/router.ts"

/**
 * Server functions: a call defined once by its Schemas, run on the server
 * and called from the browser. Underneath it is an Effect RPC (`effect/rpc`)
 * over HTTP; what sigil adds is the single-flight answer (the call's value
 * and the new data of the loaders its write invalidated), the form a page
 * submits without JavaScript, and file fields: a payload with a
 * `Schema.File` field is sent as `multipart/form-data`.
 */

/**
 * Where the server serves the calls (`POST`, Effect RPC), and each function's
 * forms and upload calls (`POST <path>/<name>`, multipart when it has file fields).
 */
export const fnPath = "/_sigil/fn"

/** The page the browser shows when it calls: the server answers with its loaders' new data. */
export const hrefHeader = "x-sigil-href"

/**
 * Marks a post to `/_sigil/fn/<name>` as an upload call from `layerClient`
 * (answered with the call's encoded `Exit`), not a form (answered with a `303`).
 */
export const callHeader = "x-sigil-call"

/** The part of an upload call that holds the payload's other fields, JSON-encoded. */
export const fieldsPart = "_sigil_fields"

/** A call that did not reach the server, or whose answer did not decode. */
export class ServerFnError extends Schema.TaggedError<ServerFnError>()(
  "ServerFnError",
  { fn: Schema.String, message: Schema.String },
) {}

/** What a call answers: its value, and the loader results its write changed. */
const answer = <S extends Schema.Top>(success: S) =>
  Schema.Struct({ value: success, state: RouterState })

/**
 * The props `fn.form(send)` spreads on a `<form>`; `enctype` is
 * `multipart/form-data` when the payload has a file field.
 */
export interface FormProps {
  readonly method: "post"
  readonly action: string
  readonly enctype: "application/x-www-form-urlencoded" | "multipart/form-data"
  readonly onSubmit: (event: SubmitEvent) => void
}

/**
 * The props `fn.button(send)` spreads on a submit `<button>`: it posts its
 * form to its own function, so one form holds the buttons of several.
 */
export interface ButtonProps {
  readonly type: "submit"
  readonly formaction: string
  readonly formmethod: "post"
  readonly formenctype:
    "application/x-www-form-urlencoded" | "multipart/form-data"
  readonly onClick: (event: MouseEvent) => void
}

/**
 * A server function. Call it like a function: `createNote({ title })` is an
 * Effect that needs `ServerFns` (the server's handlers, or the browser's
 * client), so a machine's task runs it as it runs any Effect.
 */
export interface ServerFn<
  Name extends string,
  Payload extends Schema.Struct<Schema.Struct.Fields>,
  Success extends Schema.Top,
  Error extends Schema.Top,
> {
  (
    input: Payload["Type"],
  ): Effect.Effect<Success["Type"], Error["Type"] | ServerFnError, ServerFns>
  readonly name: Name
  readonly payload: Payload
  readonly success: Success
  readonly error: Error
  /** The Effect RPC the browser calls. */
  readonly rpc: Rpc.Rpc<
    Name,
    Payload,
    ReturnType<typeof answer<Success>>,
    Error
  >
  /**
   * The props of a `<form>` that calls it: `method` and `action` post its
   * fields to the server without JavaScript (decoded with `payload`'s form
   * encoding, then a `303` back to the page); with JavaScript, a submit whose
   * fields decode is not posted but given to `send` (a machine's sender).
   */
  readonly form: (send: (input: Payload["Type"]) => void) => FormProps
  /**
   * The props of a submit `<button>` that calls it with its form's fields
   * (`formaction`): a form with buttons of several functions posts to the one
   * whose button was pressed, and with JavaScript gives that one's decoded
   * fields to its `send`.
   */
  readonly button: (send: (input: Payload["Type"]) => void) => ButtonProps
  /** Its handler, for `serverFns` on the server. */
  readonly implement: <R>(
    handler: (
      input: Payload["Type"],
    ) => Effect.Effect<Success["Type"], Error["Type"], R>,
  ) => Implementation<R>
}

export type AnyServerFn = ServerFn<
  string,
  Schema.Struct<Schema.Struct.Fields>,
  Schema.Top,
  Schema.Top
>

/** A server function with its handler. */
export interface Implementation<R> {
  readonly fn: AnyServerFn
  readonly handler: (input: unknown) => Effect.Effect<unknown, unknown, R>
}

/** How calls run: on the server its handlers, in the browser over HTTP (`ServerFn.layerClient`). */
export class ServerFns extends Context.Service<
  ServerFns,
  {
    readonly call: (
      fn: AnyServerFn,
      input: unknown,
    ) => Effect.Effect<unknown, unknown>
  }
>()("sigil/fn/ServerFns") {}

/**
 * A payload's form encoding: what a `<form>` posts, decoded the same in the
 * browser and on the server. Each field is a string (`Schema.toCodecStringTree`:
 * a number input decodes to a `Schema.Number`, `"true"` to a `Schema.Boolean`),
 * a name posted more than once is an array, and once is an array of one
 * where the field is one. A `Schema.Boolean` field is a checkbox: `"on"` (a
 * checkbox's default value) or `"true"` is `true`, absent or `"false"` is
 * `false`, anything else is refused. An array field
 * nothing posted is empty, and an optional field posted empty is absent.
 * A file field (`Schema.File`, optional or in a `Schema.Array`) takes the
 * files posted under its name; a file input left empty posts none.
 */

/** What a form posts: each field's name and value, a string or a file, in order. */
export type Entries = ReadonlyArray<readonly [string, string | File]>

const isFileAst = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isDeclaration(ast) &&
  (ast.annotations?.["representation"] as { readonly id?: unknown } | undefined)
    ?.id === "effect/schema/File"

/** How many files a payload field takes: `one` (`Schema.File`, maybe optional), `many` (`Schema.Array(Schema.File)`), or none. */
const fileFieldOf = (type: SchemaAST.AST): "one" | "many" | undefined => {
  if (isFileAst(type)) return "one"
  if (
    SchemaAST.isUnion(type) &&
    type.types.some(isFileAst) &&
    type.types.every(
      (member) => isFileAst(member) || SchemaAST.isUndefined(member),
    )
  )
    return "one"
  if (
    SchemaAST.isArrays(type) &&
    type.elements.length === 0 &&
    type.rest.length === 1 &&
    isFileAst(type.rest[0]!)
  )
    return "many"
  return undefined
}

/**
 * The files posted under each file field: one for `Schema.File` (none: the
 * field is left out), all of them for an array. A file input left empty posts
 * a file with no name and no bytes: none chosen.
 */
const chosenFiles = (
  files: ReadonlyMap<string, "one" | "many">,
  entries: Entries,
): Record<string, unknown> => {
  const chosen: Record<string, unknown> = {}
  for (const [key, kind] of files) {
    const posted = entries.flatMap(([name, value]) =>
      name === key &&
      typeof value !== "string" &&
      !(value.name === "" && value.size === 0)
        ? [value]
        : [],
    )
    if (kind === "many") chosen[key] = posted
    else if (posted.length > 0) chosen[key] = posted[0]
  }
  return chosen
}

interface Codecs {
  /** The payload's file fields, by name. */
  readonly files: ReadonlyMap<string, "one" | "many">
  /** The other fields' Struct. */
  readonly rest: Schema.Struct<Schema.Struct.Fields>
  /** The file fields' Struct: files are taken as they are. */
  readonly fileStruct: Schema.Struct<Schema.Struct.Fields>
  readonly decodeForm: (
    entries: Entries,
  ) => Exit.Exit<unknown, Schema.SchemaError>
}

const codecs = new WeakMap<Schema.Top, Codecs>()

const codecsOf = (payload: Schema.Struct<Schema.Struct.Fields>): Codecs => {
  const made = codecs.get(payload)
  if (made !== undefined) return made
  const files = new Map<string, "one" | "many">()
  for (const { name, type } of payload.ast.propertySignatures) {
    const kind = fileFieldOf(type)
    if (kind !== undefined) files.set(String(name), kind)
  }
  const pick = (file: boolean) =>
    Schema.Struct(
      Object.fromEntries(
        Object.entries(payload.fields).filter(
          ([name]) => files.has(name) === file,
        ),
      ),
    )
  const rest = pick(false)
  const fileStruct = pick(true)
  const decodeStrings = Schema.decodeUnknownExit(
    // A payload's Schemas decode without services (a server function's are sent).
    Schema.toCodecArrayFromSingle(
      Schema.toCodecStringTree(rest),
    ) as unknown as Schema.Decoder<unknown>,
  )
  const decodeFiles = Schema.decodeUnknownExit(
    fileStruct as unknown as Schema.Decoder<unknown>,
  )
  const fields = rest.ast.propertySignatures
  const decodeForm = (entries: Entries) => {
    const posted =
      files.size === 0 ? entries : entries.filter(([key]) => !files.has(key))
    const record: Record<string, unknown> = UrlParams.toRecord(
      UrlParams.fromInput(
        posted.flatMap(([key, value]) =>
          typeof value === "string" ? [[key, value] as const] : [],
        ),
      ),
    )
    for (const { name, type } of fields) {
      const key = String(name)
      const value = record[key]
      if (SchemaAST.isBoolean(type)) {
        if (value === undefined) record[key] = "false"
        else if (value === "on") record[key] = "true"
      } else if (value === undefined && SchemaAST.isArrays(type))
        record[key] = []
      else if (value === "" && SchemaAST.isOptional(type)) delete record[key]
    }
    const strings = decodeStrings(record) as Exit.Exit<
      Record<string, unknown>,
      Schema.SchemaError
    >
    if (files.size === 0 || Exit.isFailure(strings)) return strings
    return Exit.map(
      decodeFiles(chosenFiles(files, entries)) as Exit.Exit<
        Record<string, unknown>,
        Schema.SchemaError
      >,
      (decoded): unknown => ({ ...strings.value, ...decoded }),
    )
  }
  const built: Codecs = { files, rest, fileStruct, decodeForm }
  codecs.set(payload, built)
  return built
}

/** Whether a call to `fn` is an upload: its payload has a file field. */
export const hasFiles = (fn: AnyServerFn): boolean =>
  codecsOf(fn.payload).files.size > 0

/** A form's fields decoded with the function's payload (its form encoding, above). */
export const decodeForm = (
  fn: AnyServerFn,
  entries: Entries,
): Effect.Effect<unknown, Schema.SchemaError> =>
  Effect.suspend(() => codecsOf(fn.payload).decodeForm(entries))

/** An upload call's other fields: one JSON string, the payload's JSON codec. */
const fieldsCodec = (rest: Schema.Struct<Schema.Struct.Fields>) =>
  Schema.fromJsonString(Schema.toCodecJson(rest)) as unknown as Schema.Codec<
    Record<string, unknown>,
    string
  >

/**
 * An upload call's payload: its other fields from the JSON `fields` part,
 * its file fields from the posted files.
 */
export const decodeUpload = (
  fn: AnyServerFn,
  fields: string,
  entries: Entries,
): Effect.Effect<unknown, Schema.SchemaError> =>
  Effect.gen(function* () {
    const { rest, fileStruct, files } = codecsOf(fn.payload)
    const decoded = yield* Schema.decodeEffect(fieldsCodec(rest))(fields)
    const uploaded = yield* Schema.decodeEffect(
      fileStruct as unknown as Schema.Codec<
        Record<string, unknown>,
        Record<string, unknown>
      >,
    )(chosenFiles(files, entries))
    return { ...decoded, ...uploaded }
  })

/** An upload call's body: the other fields as JSON in one part, each file in a part named by its field. */
const encodeUpload = (
  fn: AnyServerFn,
  input: unknown,
): Effect.Effect<FormData, Schema.SchemaError> =>
  Effect.gen(function* () {
    const { rest, files } = codecsOf(fn.payload)
    const fields = yield* Schema.encodeUnknownEffect(fieldsCodec(rest))(input)
    const body = new FormData()
    body.append(fieldsPart, fields)
    const record = input as Record<string, unknown>
    for (const [key, kind] of files) {
      const value = record[key]
      if (value === undefined) continue
      for (const file of kind === "many"
        ? (value as ReadonlyArray<File>)
        : [value as File])
        body.append(key, file, file.name)
    }
    return body
  })

/**
 * The fields of the form `submitter` submits, with its own `name=value` as a
 * post sends them (Enter in a field has no submitter), and its files.
 */
const submitted = (
  form: HTMLFormElement,
  submitter: HTMLElement | null,
): Entries => [...new FormData(form, submitter)]

export const make = <
  const Name extends string,
  const Fields extends Schema.Struct.Fields,
  Success extends Schema.Top = typeof Schema.Void,
  Error extends Schema.Top = typeof Schema.Never,
>(
  name: Name,
  options: {
    readonly payload: Fields
    readonly success?: Success
    readonly error?: Error
  },
): ServerFn<Name, Schema.Struct<Fields>, Success, Error> => {
  const payload = Schema.Struct(options.payload)
  const success = (options.success ?? Schema.Void) as Success
  const error = (options.error ?? Schema.Never) as Error
  const action = `${fnPath}/${name}`
  const { decodeForm: decode, files } = codecsOf(payload)
  const enctype =
    files.size > 0
      ? ("multipart/form-data" as const)
      : ("application/x-www-form-urlencoded" as const)
  /** Gives the decoded fields to `send` and cancels the post; fields the Schema refuses are posted: the server answers what is wrong. */
  const submit = (
    event: Event,
    form: HTMLFormElement | null,
    submitter: HTMLElement | null,
    send: (input: Schema.Struct<Fields>["Type"]) => void,
  ) => {
    if (form === null) return
    const decoded = decode(submitted(form, submitter))
    if (Exit.isFailure(decoded)) return
    event.preventDefault()
    send(decoded.value as Schema.Struct<Fields>["Type"])
  }
  const call = (input: Schema.Struct<Fields>["Type"]) =>
    ServerFns.use((fns) =>
      fns.call(fn as unknown as AnyServerFn, input),
    ) as Effect.Effect<
      Success["Type"],
      Error["Type"] | ServerFnError,
      ServerFns
    >
  const fn = Object.assign(call, {
    payload,
    success,
    error,
    rpc: Rpc.make(name, { payload, success: answer(success), error }),
    form: (
      send: (input: Schema.Struct<Fields>["Type"]) => void,
    ): FormProps => ({
      method: "post",
      action,
      enctype,
      onSubmit: (event) => {
        // The button's own `name=value` counts, as in a post; Enter in a field has none.
        const submitter =
          (event.submitter instanceof HTMLButtonElement ||
            event.submitter instanceof HTMLInputElement) &&
          event.submitter.type === "submit"
            ? event.submitter
            : null
        // A button of another function (`fn.button`) handled its own click.
        if (
          submitter !== null &&
          submitter.hasAttribute("formaction") &&
          submitter.getAttribute("formaction") !== action
        )
          return
        submit(event, event.currentTarget as HTMLFormElement, submitter, send)
      },
    }),
    button: (
      send: (input: Schema.Struct<Fields>["Type"]) => void,
    ): ButtonProps => ({
      type: "submit",
      formaction: action,
      formmethod: "post",
      formenctype: enctype,
      // Enter in a field clicks the form's first submit button, so this runs for it too.
      onClick: (event) => {
        const button = event.currentTarget as HTMLButtonElement
        submit(event, button.form, button, send)
      },
    }),
    implement: <R>(
      handler: (
        input: Schema.Struct<Fields>["Type"],
      ) => Effect.Effect<Success["Type"], Error["Type"], R>,
    ): Implementation<R> => ({
      fn: fn as unknown as AnyServerFn,
      handler: handler as Implementation<R>["handler"],
    }),
  })
  // `name` is a function's own read-only property: define it.
  Object.defineProperty(fn, "name", { value: name })
  return fn as unknown as ServerFn<Name, Schema.Struct<Fields>, Success, Error>
}

/**
 * How an upload call's answer is encoded: the RPC's own `Exit` (the answer,
 * or the `error` Schema's failure, or a defect), in its JSON codec.
 */
export const answerCodec = (fn: AnyServerFn) =>
  Schema.toCodecJson(Rpc.exitSchema(fn.rpc))

/**
 * The browser's `ServerFns`: each call is an Effect RPC to the server
 * (`POST /_sigil/fn`, JSON), except a call whose payload has a file field: it
 * posts `multipart/form-data` to `/_sigil/fn/<name>` (the other fields as
 * JSON in one part, each file in a part named by its field) and gets the
 * same answer. A call made from a page (whose services hold the
 * `Router`) sends the page's URL, so the answer carries the new data of the
 * page's loaders that the write invalidated, applied with `router.apply`
 * before the call returns; elsewhere the invalidated keys reload what reads
 * them. Its page id (`origin()`) goes along, so the live channel's echo of the
 * write is skipped.
 */
const isClientError = Schema.is(RpcClientError.RpcClientError)

export const layerClient: Layer.Layer<
  ServerFns,
  never,
  HttpClient.HttpClient | Reactivity.Reactivity
> = Layer.effect(
  ServerFns,
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity
    const client = yield* HttpClient.HttpClient
    const http = client.pipe(
      HttpClient.mapRequest(HttpClientRequest.setUrl(fnPath)),
    )
    const protocol = yield* RpcClient.makeProtocolHttp(http).pipe(
      Effect.provide(RpcSerialization.layerJson),
    )
    const scope = yield* Effect.scope
    type Answer = { readonly value: unknown; readonly state: RouterState }
    type Send = (input: unknown) => Effect.Effect<Answer, unknown>
    /** An upload call: multipart to `/_sigil/fn/<name>`, answered with the call's encoded `Exit`. */
    const upload = (
      fn: AnyServerFn,
      input: unknown,
      headers: Record<string, string>,
    ): Effect.Effect<Answer, unknown> =>
      Effect.gen(function* () {
        const body = yield* encodeUpload(fn, input)
        const response = yield* client.execute(
          HttpClientRequest.post(`${fnPath}/${fn.name}`).pipe(
            HttpClientRequest.setHeaders({ ...headers, [callHeader]: "1" }),
            HttpClientRequest.bodyFormData(body),
          ),
        )
        const ok = yield* HttpClientResponse.filterStatusOk(response)
        const exit = yield* Schema.decodeEffect(
          answerCodec(fn) as unknown as Schema.Codec<
            Exit.Exit<Answer, unknown>,
            unknown
          >,
        )(yield* ok.json)
        return yield* exit
      }).pipe(
        Effect.catchIf(
          (error): error is { readonly message: string } =>
            Schema.isSchemaError(error) ||
            HttpClientError.isHttpClientError(error),
          (error) =>
            Effect.fail(
              new ServerFnError({ fn: fn.name, message: error.message }),
            ),
        ),
      )
    // One RPC client per function, made on its first call and kept with the Layer.
    const clients = new Map<string, Send>()
    const clientOf = (fn: AnyServerFn): Effect.Effect<Send> => {
      const made = clients.get(fn.name)
      if (made !== undefined) return Effect.succeed(made)
      return RpcClient.make(RpcGroup.make(fn.rpc)).pipe(
        Effect.map((client) => {
          const send = (client as unknown as Record<string, Send>)[fn.name]!
          clients.set(fn.name, send)
          return send
        }),
        Effect.provideService(RpcClient.Protocol, protocol),
        Effect.provideService(Scope.Scope, scope),
      )
    }
    return ServerFns.of({
      call: Effect.fnUntraced(function* (fn, input) {
        const router = yield* Effect.serviceOption(Router)
        const headers: Record<string, string> = {
          [originHeader]: origin(),
          ...(Option.isSome(router)
            ? { [hrefHeader]: router.value.location().href }
            : {}),
        }
        const { value, state } = hasFiles(fn)
          ? yield* upload(fn, input, headers)
          : yield* (yield* clientOf(fn))(input).pipe(
              RpcClient.withHeaders(headers),
              Effect.mapError((error) =>
                isClientError(error)
                  ? new ServerFnError({ fn: fn.name, message: error.message })
                  : error,
              ),
            )
        if (Option.isSome(router)) yield* router.value.apply(state)
        else yield* reactivity.invalidate(state.keys)
        return value
      }),
    })
  }),
)

/**
 * A `ServerFns` outside a request: each call runs its handler in place, in
 * the caller's fiber, with this Layer's services under the caller's. For a
 * test that renders pages or drives a scene against the handlers, or a
 * script; a server serves them with `serverFns`, whose `ServerFns` is the
 * request's.
 */
export const layerInPlace = <
  const Implementations extends ReadonlyArray<Implementation<unknown>>,
>(
  implementations: Implementations,
): Layer.Layer<
  ServerFns,
  never,
  Implementations extends ReadonlyArray<Implementation<infer R>> ? R : never
> =>
  Layer.effect(
    ServerFns,
    Effect.map(Effect.context<never>(), (context) => {
      const byName = new Map(
        implementations.map((implementation) => [
          implementation.fn.name,
          implementation,
        ]),
      )
      return ServerFns.of({
        call: (fn, input) =>
          Effect.provideContext(
            byName.get(fn.name)!.handler(input) as Effect.Effect<
              unknown,
              unknown
            >,
            context,
          ),
      })
    }),
  ) as never
