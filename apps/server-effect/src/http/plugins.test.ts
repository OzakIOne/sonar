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
        actions: [
          { name: "echo", description: "Echo the input" },
          { name: "bump", description: "Read, wait, write" },
          { name: "double", description: "Write twice at once" },
          { name: "scan", description: "Request a library scan" },
          { name: "hold", description: "Wait for release", queue: "slow" },
          { name: "release", description: "Let hold finish" },
          { name: "overlap", description: "Report simultaneous runs", queue: "slow" },
          { name: "sneak", description: "Write outside the storage queue", queue: "slow" },
        ],
      }),
    );
    await writeFile(
      join(pluginDir, "plugin.js"),
      [
        "const pause = () => new Promise((resolve) => setTimeout(resolve, 20));",
        "let release = () => undefined;",
        "const released = new Promise((resolve) => { release = resolve; });",
        "let running = 0;",
        "export default { actions: {",
        "  echo: async (input, context) => { await context.storage.write(input); return { echoed: input }; },",
        "  bump: async (_input, context) => {",
        "    const current = await context.storage.read();",
        "    const count = typeof current === 'object' && current !== null && 'count' in current ? Number(current.count) : 0;",
        "    await pause();",
        "    await context.storage.write({ count: count + 1 });",
        "    return { count: count + 1 };",
        "  },",
        "  double: async (_input, context) => {",
        "    await Promise.all([context.storage.write({ a: 1 }), context.storage.write({ b: 2 })]);",
        "    return { ok: true };",
        "  },",
        "  scan: async (_input, context) => { await context.requestLibraryScan(); return { requested: true }; },",
        "  hold: async () => { await released; return { held: true }; },",
        "  release: async () => { release(); return { released: true }; },",
        "  overlap: async () => {",
        "    running += 1;",
        "    const seen = running;",
        "    await pause();",
        "    running -= 1;",
        "    return { running: seen };",
        "  },",
        "  sneak: async (_input, context) => { await context.storage.write({ lost: true }); return {}; },",
        "} };",
        "",
      ].join("\n"),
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
    config: { inboxDir: join(root, "inbox"), libraryDir: join(root, "library") },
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
    expect(plugin).toMatchObject({ id: "echo" });
    const actions = (plugin?.["actions"] ?? []) as ReadonlyArray<Record<string, unknown>>;
    expect(actions[0]).toMatchObject({ name: "echo" });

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

  test("starts a library scan when a plugin action requests one", async () => {
    const ran = await app.handle(
      request("POST", "/api/v1/plugins/echo/actions/scan", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: {},
      }),
    );
    expect(ran.status).toBe(200);
    expect(await readJson(ran)).toEqual({ ok: true, result: { requested: true } });

    const deadline = Date.now() + 10_000;
    let states: ReadonlyArray<unknown> = [];
    while (Date.now() < deadline) {
      const listed = await app.handle(
        request("GET", "/api/v1/jobs?kind=scan", { cookie: app.cookie }),
      );
      const items = (await readJson(listed))["items"];
      states = Array.isArray(items) ? items.map((item) => item["state"]) : [];
      if (states.includes("succeeded")) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(states).toEqual(["succeeded"]);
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

  test("runs two concurrent reads-modify-writes without losing one", async () => {
    const bump = () =>
      app.handle(
        request("POST", "/api/v1/plugins/echo/actions/bump", {
          cookie: app.cookie,
          csrf: app.csrf,
          body: {},
        }),
      );
    const [first, second] = await Promise.all([bump(), bump()]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);

    const stored = JSON.parse(
      await readFile(join(app.root, "plugins", "echo", "state.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(stored["count"]).toBe(2);
  });

  test("runs two concurrent writes without colliding on the temporary file", async () => {
    const response = await app.handle(
      request("POST", "/api/v1/plugins/echo/actions/double", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: {},
      }),
    );
    expect(response.status).toBe(200);
    const stored = JSON.parse(
      await readFile(join(app.root, "plugins", "echo", "state.json"), "utf8"),
    ) as Record<string, unknown>;
    expect([{ a: 1 }, { b: 2 }]).toContainEqual(stored);
  });

  const act = (action: string) =>
    app.handle(
      request("POST", `/api/v1/plugins/echo/actions/${action}`, {
        cookie: app.cookie,
        csrf: app.csrf,
        body: {},
      }),
    );

  test("runs the other actions while one with its own queue is still working", async () => {
    const held = act("hold");
    expect((await act("release")).status).toBe(200);
    expect(await readJson(await held)).toMatchObject({ result: { held: true } });
  });

  test("runs the actions of one queue in turn", async () => {
    const [first, second] = await Promise.all([act("overlap"), act("overlap")]);
    expect(await readJson(first)).toMatchObject({ result: { running: 1 } });
    expect(await readJson(second)).toMatchObject({ result: { running: 1 } });
  });

  test("refuses a storage write from an action with its own queue", async () => {
    const refused = await act("sneak");
    expect(refused.status).toBe(500);
    expect(await readJson(refused)).toMatchObject({ code: "plugin_error" });
    await expect(readFile(join(app.root, "plugins", "echo", "state.json"))).rejects.toThrow();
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
