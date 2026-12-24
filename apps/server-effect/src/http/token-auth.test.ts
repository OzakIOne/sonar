import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";

const apiToken = "test-api-token-0123456789abcdef";

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly base: string;
}

interface Login {
  readonly cookie: string;
  readonly csrf: string;
}

const readJsonObject = async (response: Response): Promise<Record<string, unknown>> => {
  const parsed: unknown = await response.json();
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("expected a JSON object");
  }
  return Object.fromEntries(Object.entries(parsed));
};

const jsonRequest = (
  method: string,
  path: string,
  options: { body?: unknown; cookie?: string; csrf?: string; token?: string } = {},
): Request => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.csrf !== undefined) headers["x-sonar-csrf"] = options.csrf;
  if (options.token !== undefined) headers["authorization"] = `Bearer ${options.token}`;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://localhost${path}`, init);
};

const createApp = async (): Promise<TestApp> => {
  const base = join(tmpdir(), `sonar-token-auth-${randomUUID()}`);
  await mkdir(join(base, "library"), { recursive: true });
  await mkdir(join(base, "inbox"), { recursive: true });
  await mkdir(join(base, "cache"), { recursive: true });
  const filename = join(base, "sonar.db");
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: {
      apiToken,
      libraryDir: join(base, "library"),
      inboxDir: join(base, "inbox"),
      cacheDir: join(base, "cache"),
    },
  });
  return { handle: web.handler, dispose: web.dispose, base };
};

const loginAsOwner = async (app: TestApp): Promise<Login> => {
  const setup = await app.handle(
    jsonRequest("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const session = setup.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith("sonar_session="));
  if (session === undefined) throw new Error("missing sonar_session cookie");
  const csrf = (await readJsonObject(setup))["csrfToken"];
  if (typeof csrf !== "string") throw new Error("missing csrfToken");
  return { cookie: session.split(";")[0] ?? "", csrf };
};

describe("api token authentication", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    await rm(app.base, { recursive: true, force: true });
  });

  test("rejects a scan without credentials", async () => {
    const response = await app.handle(jsonRequest("POST", "/api/v1/library/scan"));
    expect(response.status).toBe(401);
    expect(await readJsonObject(response)).toMatchObject({ code: "unauthenticated" });
  });

  test("rejects a scan with a wrong bearer token", async () => {
    const response = await app.handle(
      jsonRequest("POST", "/api/v1/library/scan", {
        token: "wrong-api-token-0123456789abcdef",
      }),
    );
    expect(response.status).toBe(401);
    expect(await readJsonObject(response)).toMatchObject({ code: "unauthenticated" });
  });

  test("accepts a scan with a bearer token and no session or CSRF header", async () => {
    const response = await app.handle(
      jsonRequest("POST", "/api/v1/library/scan", { token: apiToken }),
    );
    expect(response.status).toBe(202);
    expect(await readJsonObject(response)).toMatchObject({ kind: "scan" });
  });

  test("keeps the session and CSRF path for the scan", async () => {
    const login = await loginAsOwner(app);

    const denied = await app.handle(
      jsonRequest("POST", "/api/v1/library/scan", { cookie: login.cookie }),
    );
    expect(denied.status).toBe(403);
    expect(await readJsonObject(denied)).toMatchObject({ code: "csrf_missing" });

    const accepted = await app.handle(
      jsonRequest("POST", "/api/v1/library/scan", { cookie: login.cookie, csrf: login.csrf }),
    );
    expect(accepted.status).toBe(202);
    expect(await readJsonObject(accepted)).toMatchObject({ kind: "scan" });
  });

  test("acts as the owner on the other routes once the setup is done", async () => {
    const readUsers = () => app.handle(jsonRequest("GET", "/api/v1/users", { token: apiToken }));
    const beforeSetup = await readUsers();
    expect(beforeSetup.status).toBe(401);
    expect(await readJsonObject(beforeSetup)).toMatchObject({ code: "unauthenticated" });

    await loginAsOwner(app);
    expect((await readUsers()).status).toBe(200);
    const me = await app.handle(jsonRequest("GET", "/api/v1/auth/me", { token: apiToken }));
    expect(await readJsonObject(me)).toMatchObject({
      user: { username: "owner", role: "owner" },
      csrfToken: null,
    });
    const wrong = await app.handle(
      jsonRequest("GET", "/api/v1/users", { token: "wrong-api-token-0123456789abcdef" }),
    );
    expect(wrong.status).toBe(401);
  });
});
