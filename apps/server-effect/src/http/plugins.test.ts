import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { hashPassword } from "../auth/password.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { loadPlugins } from "../plugins/loader.ts";
import { insertUser } from "../repositories/users.ts";
import { createWebHandler } from "./app.ts";
import {
  jsonRequest as request,
  readJsonObject as readJson,
  sessionCookie,
} from "./test-helpers.ts";

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
  readonly csrf: string;
  readonly root: string;
}

const createApp = async (options: { readonly installEcho?: boolean } = {}): Promise<TestApp> => {
  const root = await mkdtemp(join(tmpdir(), `sonar-plugins-${randomUUID()}-`));
  const pluginDir = join(root, "plugins", "echo");
  if (options.installEcho !== false) {
    await mkdir(pluginDir, { recursive: true });
    await writeFile(
      join(pluginDir, "plugin.json"),
      JSON.stringify({
        id: "echo",
        name: "Echo",
        version: "1.0.0",
        description: "Echoes its input",
        apiVersion: 1,
        actions: [{ name: "echo", description: "Echo the input" }],
      }),
    );
    await writeFile(
      join(pluginDir, "plugin.js"),
      "export default { actions: { echo: async (input, context) => { await context.storage.write(input); return { echoed: input }; } } };\n",
    );
  }
  const host = await loadPlugins({
    directory: join(root, "plugins"),
    dataDir: root,
    logger: () => undefined,
  });

  const filename = join(root, "sonar.db");
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    plugins: host,
  });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const body = await readJson(setup);
  return {
    handle: web.handler,
    dispose: web.dispose,
    filename,
    cookie: sessionCookie(setup),
    csrf: String(body["csrfToken"]),
    root,
  };
};

describe("plugin HTTP API", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    await rm(app.root, { recursive: true, force: true });
  });

  test("lists plugins and runs an action with CSRF", async () => {
    const listed = await app.handle(request("GET", "/api/v1/plugins", { cookie: app.cookie }));
    expect(listed.status).toBe(200);
    const list = await readJson(listed);
    expect(list["total"]).toBe(1);
    const plugin = (list["items"] as ReadonlyArray<Record<string, unknown>>)[0];
    expect(plugin).toMatchObject({ id: "echo", actions: [{ name: "echo" }] });

    const ran = await app.handle(
      request("POST", "/api/v1/plugins/echo/actions/echo", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { input: { hello: "world" } },
      }),
    );
    expect(ran.status).toBe(200);
    expect(await readJson(ran)).toEqual({ ok: true, result: { echoed: { hello: "world" } } });

    const noCsrf = await app.handle(
      request("POST", "/api/v1/plugins/echo/actions/echo", {
        cookie: app.cookie,
        body: { input: null },
      }),
    );
    expect(noCsrf.status).toBe(403);

    const unknown = await app.handle(
      request("POST", "/api/v1/plugins/echo/actions/nope", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: {},
      }),
    );
    expect(unknown.status).toBe(404);
    expect(await readJson(unknown)).toMatchObject({ code: "action_not_found" });
  });

  test("answers a contract-shaped list when no plugin is loaded", async () => {
    await app.dispose();
    app = await createApp({ installEcho: false });
    const listed = await app.handle(request("GET", "/api/v1/plugins", { cookie: app.cookie }));
    expect(listed.status).toBe(200);
    const list = await readJson(listed);
    expect(list["items"]).toEqual([]);
    expect(list["total"]).toBe(0);
    expect(Number(list["limit"])).toBeGreaterThanOrEqual(1);
  });

  test("refuses a null action input the contract does not allow", async () => {
    const nulled = await app.handle(
      request("POST", "/api/v1/plugins/echo/actions/echo", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { input: null },
      }),
    );
    expect(nulled.status).toBe(422);
    expect(await readJson(nulled)).toMatchObject({ code: "invalid_body" });

    const scalar = await app.handle(
      request("POST", "/api/v1/plugins/echo/actions/echo", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { input: "plain" },
      }),
    );
    expect(scalar.status).toBe(422);
    expect(await readJson(scalar)).toMatchObject({ code: "invalid_body" });
  });

  test("denies plugin actions to an authenticated member with valid CSRF", async () => {
    const password = "member-password";
    await Effect.runPromise(
      Effect.gen(function* () {
        const passwordHash = yield* hashPassword(password);
        yield* insertUser({
          id: randomUUID(),
          username: "member",
          displayName: "Member",
          passwordHash,
          role: "member",
          createdAt: "2026-01-01T00:00:00Z",
        });
      }).pipe(Effect.provide(databaseLayer({ filename: app.filename }))),
    );
    const login = await app.handle(
      request("POST", "/api/v1/auth/login", { body: { username: "member", password } }),
    );
    expect(login.status).toBe(200);
    const cookie = sessionCookie(login);
    const csrf = String((await readJson(login))["csrfToken"]);

    const ownerState = { source: "owner" };
    const initialized = await app.handle(
      request("POST", "/api/v1/plugins/echo/actions/echo", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { input: ownerState },
      }),
    );
    expect(initialized.status).toBe(200);
    expect((await app.handle(request("GET", "/api/v1/plugins", { cookie }))).status).toBe(200);

    const refused = await app.handle(
      request("POST", "/api/v1/plugins/echo/actions/echo", {
        cookie,
        csrf,
        body: { input: { source: "member" } },
      }),
    );
    expect(refused.status).toBe(403);
    expect(await readJson(refused)).toMatchObject({ code: "forbidden" });
    const stored = await readFile(join(app.root, "plugins", "echo", "state.json"), "utf8");
    expect(JSON.parse(stored)).toEqual(ownerState);
  });
});
