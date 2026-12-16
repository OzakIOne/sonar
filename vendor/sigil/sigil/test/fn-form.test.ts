// @vitest-environment node
// Node's Request: happy-dom's drops the Referer header, as a browser's fetch does.
import { it } from "@effect/vitest"
import { Effect, Ref } from "effect"
import { expect } from "vitest"
import { makeServer } from "./fn-app.tsx"

it.effect(
  "without JavaScript, the form posts its fields: decoded with the same Schema, then 303 back to the page",
  () =>
    Effect.gen(function* () {
      const server = yield* makeServer
      const post = (body: string) =>
        Effect.promise(() =>
          server.fetch("/_sigil/fn/addNote", {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              referer: "http://app.local/notes?sort=title",
            },
            body,
          }),
        )
      const added = yield* post("title=five")
      expect(added.status).toBe(303)
      expect(added.headers.get("location")).toBe("/notes?sort=title")
      expect(
        (yield* Ref.get(server.db.notes)).map((note) => note.title),
      ).toEqual(["one", "five"])
      const empty = yield* post("title=")
      expect(empty.status).toBe(400)
      const taken = yield* post("title=five")
      expect(taken.status).toBe(400)
      expect(yield* Effect.promise(() => taken.text())).toContain("TitleTaken")
      expect(yield* Ref.get(server.db.notes)).toHaveLength(2)
    }).pipe(Effect.scoped),
)
