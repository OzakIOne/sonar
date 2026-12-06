import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { jsonRequest } from "./test-helpers.ts";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn !== undefined) await fn();
  }
});

const makeHandler = async (allowedOrigins: ReadonlyArray<string>) => {
  const dir = mkdtempSync(join(tmpdir(), "sonar-cors-"));
  const filename = join(dir, "sonar.db");
  await Effect.runPromise(runMigrations.pipe(Effect.provide(databaseLayer({ filename }))));
  const web = createWebHandler({
    filename,
    secret: "cors-test-secret",
    config: { allowedOrigins },
  });
  cleanups.push(async () => {
    await web.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  return web.handler;
};

describe("CORS and cross-origin cookies (SONAR_ALLOWED_ORIGINS)", () => {
  test("answers preflight OPTIONS and sets CORS + SameSite=None; Secure cookies for allowed origins", async () => {
    const origin = "https://sonar.taile111.ts.net";
    const handler = await makeHandler([origin]);

    const preflight = await handler(
      new Request("http://localhost/api/v1/auth/status", {
        method: "OPTIONS",
        headers: {
          origin,
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type, x-sonar-csrf",
        },
      }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
    expect(preflight.headers.get("access-control-allow-credentials")).toBe("true");

    const setup = await handler(
      new Request("http://localhost/api/v1/auth/setup", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ username: "owner", password: "correct horse battery" }),
      }),
    );
    expect(setup.status).toBe(201);
    expect(setup.headers.get("access-control-allow-origin")).toBe(origin);
    const cookies = setup.headers.getSetCookie();
    expect(cookies.some((c) => c.includes("SameSite=None") && c.includes("Secure"))).toBe(true);

    const rejected = await handler(
      new Request("http://localhost/api/v1/auth/status", {
        method: "GET",
        headers: { origin: "https://evil.example" },
      }),
    );
    expect(rejected.headers.get("access-control-allow-origin")).not.toBe("https://evil.example");
  });

  test("omits CORS headers and keeps SameSite=Lax when allowedOrigins is empty", async () => {
    const handler = await makeHandler([]);
    const setup = await handler(
      jsonRequest("POST", "/api/v1/auth/setup", {
        body: {
          username: "owner",
          password: "correct horse battery",
        },
      }),
    );
    expect(setup.status).toBe(201);
    expect(setup.headers.get("access-control-allow-origin")).toBeNull();
    const cookies = setup.headers.getSetCookie();
    expect(cookies.some((c) => c.includes("SameSite=Lax"))).toBe(true);
  });
});
