/** What `Reactivity` accepts as keys. */
export type KeysInput =
  ReadonlyArray<unknown> | Readonly<Record<string, ReadonlyArray<unknown>>>

/** The keys as the strings a page registers: names, and `name:id` for record ids. */
export const flatten = (keys: KeysInput): Array<string> => {
  if (Array.isArray(keys)) return keys.map(String)
  const out: Array<string> = []
  for (const [name, ids] of Object.entries(keys) as Array<
    [string, ReadonlyArray<unknown>]
  >) {
    out.push(name)
    for (const id of ids) out.push(`${name}:${String(id)}`)
  }
  return out
}
