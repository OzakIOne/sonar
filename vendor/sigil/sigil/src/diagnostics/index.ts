import { Effect } from "effect"
import { note } from "../instrumentation/instrumentation.ts"
import { type Diagnostic, report } from "./codes.ts"

export * from "./codes.ts"

/** Logs the report of `diagnostic` at `level`, annotated with `sigil.code`. */
export const diagnose = (
  diagnostic: Diagnostic,
  options: {
    readonly where?: string
    readonly cause?: unknown
    readonly level?: "Warning" | "Error"
  } = {},
): Effect.Effect<void> => {
  const message = report(diagnostic, options.where)
  const log = options.level === "Error" ? Effect.logError : Effect.logWarning
  return (
    options.cause === undefined ? log(message) : log(message, options.cause)
  ).pipe(
    Effect.annotateLogs("sigil.code", diagnostic.code),
    Effect.andThen(
      note("diagnostic", diagnostic.code, {
        level: options.level ?? "Warning",
        ...(options.where === undefined ? {} : { where: options.where }),
      }),
    ),
  )
}
