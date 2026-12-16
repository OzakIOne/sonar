import { Redacted } from "effect"

const hidden = Redacted.make("<redacted>")

/**
 * `value` with every `Redacted` inside it replaced by one that holds
 * `"<redacted>"`, so encoding it for the event log, the replay or a WebMCP
 * tool never writes the secret. Returns `value` itself when it holds none.
 */
export const redact = <A>(value: A): A => {
  if (typeof value !== "object" || value === null) return value
  if (Redacted.isRedacted(value)) return hidden as A
  if (Array.isArray(value)) {
    let copy: Array<unknown> | undefined
    for (let i = 0; i < value.length; i++) {
      const item = redact(value[i] as unknown)
      if (item !== value[i]) (copy ??= [...value])[i] = item
    }
    return (copy ?? value) as A
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) return value
  const fields = value as Record<string, unknown>
  let copy: Record<string, unknown> | undefined
  for (const key of Object.keys(fields)) {
    const next = redact(fields[key])
    if (next !== fields[key]) (copy ??= { ...fields })[key] = next
  }
  return (copy ?? value) as A
}
