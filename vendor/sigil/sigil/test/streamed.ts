import { Effect, Fiber, Stream } from "effect"
import type { HttpServerResponse } from "effect/http"

/**
 * Reading a streamed page (`renderDocument`) in tests: its chunks as they
 * come, and putting them in happy-dom as the browser's parser would.
 */

const textOf = (response: HttpServerResponse.HttpServerResponse) => {
  if (response.body._tag !== "Stream")
    throw new Error(`a ${response.body._tag} body, not a stream`)
  return Stream.decodeText(response.body.stream)
}

/** The whole body. */
export const bodyOf = (response: HttpServerResponse.HttpServerResponse) =>
  Stream.mkString(textOf(response)).pipe(Effect.orDie)

/**
 * Reads the body in the background: `chunks` holds what came so far, in
 * order; `done` waits for the end.
 */
export const readChunks = Effect.fnUntraced(function* (
  response: HttpServerResponse.HttpServerResponse,
) {
  const chunks: Array<string> = []
  const fiber = yield* Effect.forkChild(
    Stream.runForEach(textOf(response), (chunk) =>
      Effect.sync(() => chunks.push(chunk)),
    ).pipe(Effect.orDie),
  )
  return { chunks, done: Fiber.join(fiber), fiber }
})

/**
 * Puts `html` at the end of `parent` and runs its inline scripts in document
 * order with `document.currentScript` set, as a browser does while it parses a
 * page (happy-dom does not run scripts).
 */
export const feed = (parent: Node, html: string): void => {
  const template = document.createElement("template")
  template.innerHTML = html
  const scripts = Array.from(template.content.querySelectorAll("script"))
  parent.appendChild(template.content)
  for (const script of scripts) {
    if (script.type !== "" && script.type !== "text/javascript") continue
    Object.defineProperty(document, "currentScript", {
      value: script,
      configurable: true,
    })
    try {
      new Function(script.textContent ?? "")()
    } finally {
      delete (document as { currentScript?: unknown }).currentScript
    }
  }
}
