import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { sortClause } from "./sort-sql.ts";

const clauseOf = (
  table: Record<string, string>,
  sort: string | undefined,
  fallback: string,
  uniqueColumn: string,
): string => Effect.runSync(sortClause({ table, sort, fallback, uniqueColumn })).clause;

describe("sort clause", () => {
  const table = {
    name: "a.name COLLATE NOCASE ASC",
    "-name": "a.name COLLATE NOCASE DESC",
  };

  test("ends every sort with the unique column", () => {
    expect(clauseOf(table, "name", "name", "a.id")).toBe("a.name COLLATE NOCASE ASC, a.id ASC");
    expect(clauseOf(table, "-name", "name", "a.id")).toBe("a.name COLLATE NOCASE DESC, a.id ASC");
  });

  test("keeps the tie-break ascending when the sort is descending", () => {
    expect(clauseOf(table, "-name", "name", "a.id").endsWith(", a.id ASC")).toBe(true);
  });

  test("falls back to the default sort, tie-break included", () => {
    expect(
      Effect.runSync(
        sortClause({ table, sort: undefined, fallback: "-name", uniqueColumn: "a.id" }),
      ).key,
    ).toBe("-name");
    expect(clauseOf(table, undefined, "-name", "a.id")).toBe(
      "a.name COLLATE NOCASE DESC, a.id ASC",
    );
  });

  test("rejects a sort the table does not declare", () => {
    const failure = Effect.runSync(
      Effect.flip(sortClause({ table, sort: "bogus", fallback: "name", uniqueColumn: "a.id" })),
    );
    expect(failure).toMatchObject({ code: "invalid_sort", status: 422 });
  });
});
