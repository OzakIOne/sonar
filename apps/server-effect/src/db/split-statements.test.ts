import { readFileSync } from "node:fs";
import { SCHEMA_PATH } from "@sonar/contract";
import { describe, expect, test } from "vitest";
import { splitStatements } from "./split-statements.ts";

describe("splitStatements", () => {
  test("keeps trigger bodies together", () => {
    const statements = splitStatements(`
      CREATE TABLE a (id TEXT);
      CREATE TRIGGER t AFTER INSERT ON a BEGIN
        INSERT INTO a (id) VALUES (new.id);
      END;
      INSERT INTO a (id) VALUES ('it''s');
    `);

    expect(statements).toHaveLength(3);
    expect(statements[1]).toContain("BEGIN");
    expect(statements[1]?.endsWith("END;")).toBe(true);
    expect(statements[2]).toContain("it''s");
  });

  test("splits the canonical schema without empty statements", () => {
    const statements = splitStatements(readFileSync(SCHEMA_PATH, "utf8"));

    expect(statements.length).toBeGreaterThan(40);
    expect(statements.some((statement) => statement.trim().length === 0)).toBe(false);
    expect(statements.every((statement) => statement.endsWith(";"))).toBe(true);
  });
});
