import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { jsonRequest as request, readJsonObject as readJson } from "./test-helpers.ts";

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
  readonly csrf: string;
}

const PATH = "/api/v1/settings/appearance";

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-appearance-${randomUUID()}.db`);
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({ filename, secret: "test-secret", config: {} });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const cookies = setup.headers.getSetCookie();
  const cookie =
    (cookies.find((value) => value.startsWith("sonar_session=")) ?? "").split(";")[0] ?? "";
  const body = await readJson(setup);
  return {
    handle: web.handler,
    dispose: web.dispose,
    filename,
    cookie,
    csrf: String(body["csrfToken"]),
  };
};

describe("appearance settings", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    await rm(app.filename, { force: true });
    await rm(`${app.filename}-wal`, { force: true });
    await rm(`${app.filename}-shm`, { force: true });
  });

  test("the theme starts unset and follows the account once saved", async () => {
    const initial = await app.handle(request("GET", PATH, { cookie: app.cookie }));
    expect(initial.status).toBe(200);
    expect(await readJson(initial)).toEqual({ theme: null, locale: null });

    const saved = await app.handle(
      request("PUT", PATH, { cookie: app.cookie, csrf: app.csrf, body: { theme: "nord" } }),
    );
    expect(saved.status).toBe(200);
    expect(await readJson(saved)).toEqual({ theme: "nord", locale: null });

    const login = await app.handle(
      request("POST", "/api/v1/auth/login", {
        body: { username: "owner", password: "correct horse" },
      }),
    );
    const otherCookie =
      (
        login.headers.getSetCookie().find((value) => value.startsWith("sonar_session=")) ?? ""
      ).split(";")[0] ?? "";
    const reread = await app.handle(request("GET", PATH, { cookie: otherCookie }));
    expect(await readJson(reread)).toEqual({ theme: "nord", locale: null });

    const cleared = await app.handle(
      request("PUT", PATH, { cookie: app.cookie, csrf: app.csrf, body: { theme: null } }),
    );
    expect(await readJson(cleared)).toEqual({ theme: null, locale: null });
  });

  test("the language is saved without touching the theme", async () => {
    await app.handle(
      request("PUT", PATH, { cookie: app.cookie, csrf: app.csrf, body: { theme: "nord" } }),
    );
    const saved = await app.handle(
      request("PUT", PATH, { cookie: app.cookie, csrf: app.csrf, body: { locale: "en" } }),
    );
    expect(saved.status).toBe(200);
    expect(await readJson(saved)).toEqual({ theme: "nord", locale: "en" });
    const reread = await app.handle(request("GET", PATH, { cookie: app.cookie }));
    expect(await readJson(reread)).toEqual({ theme: "nord", locale: "en" });
  });

  test("an unknown language is refused", async () => {
    const response = await app.handle(
      request("PUT", PATH, { cookie: app.cookie, csrf: app.csrf, body: { locale: "xx" } }),
    );
    expect(response.status).toBe(422);
  });

  test("an invalid theme id is refused", async () => {
    const response = await app.handle(
      request("PUT", PATH, {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { theme: "../../etc/passwd" },
      }),
    );
    expect(response.status).toBe(422);
  });

  test("a change without the csrf token is refused", async () => {
    const response = await app.handle(
      request("PUT", PATH, { cookie: app.cookie, body: { theme: "nord" } }),
    );
    expect(response.status).toBe(403);
  });

  test("an anonymous reader is refused", async () => {
    const response = await app.handle(request("GET", PATH));
    expect(response.status).toBe(401);
  });
});
