import { expect, test } from "vitest";
import { Effect } from "effect";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { listFacets } from "./facets.ts";

test("lists the nine seeded facets", async () => {
  const facets = await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        yield* runMigrations;
        return yield* listFacets;
      }),
      databaseLayer({ filename: ":memory:" }),
    ),
  );

  expect(facets).toHaveLength(9);
  expect(facets.map((facet) => facet.key)).toContain("contexte");
  expect(
    facets.every(
      (facet) =>
        facet.multiple ===
        (facet.key === "genre" ||
          facet.key === "mood" ||
          facet.key === "contexte" ||
          facet.key === "custom"),
    ),
  ).toBe(true);
});
