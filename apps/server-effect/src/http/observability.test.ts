import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";

describe("HTTP observability", () => {
  let filename = "";
  let handler: (request: Request) => Promise<Response>;
  let dispose: () => Promise<void>;

  beforeEach(async () => {
    filename = join(tmpdir(), `sonar-obs-${randomUUID()}.db`);
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    const web = createWebHandler({ filename, secret: "test-secret" });
    handler = web.handler;
    dispose = web.dispose;
  });

  afterEach(async () => {
    await dispose();
    await rm(filename, { force: true });
    await rm(`${filename}-wal`, { force: true });
    await rm(`${filename}-shm`, { force: true });
  });

  test("adds and propagates a request id", async () => {
    const response = await handler(
      new Request("http://localhost/version", {
        headers: { "x-request-id": "test-request-id" },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-request-id")).toBe("test-request-id");
  });

  test("generates a request id when missing", async () => {
    const response = await handler(new Request("http://localhost/version"));
    expect(response.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });
});
