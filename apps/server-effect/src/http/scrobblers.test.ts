import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { loadPlugins } from "../plugins/loader.ts";
import { createWebHandler } from "./app.ts";
import {
  asRecordArray,
  csrfOf,
  jsonRequest as request,
  readJsonObject as readJson,
  sessionCookie,
} from "./test-helpers.ts";

const TRACK_ID = "00000000-0000-7000-8000-000000000100";
const TOKEN = "good-token";
const SUPPLIED_PLUGIN = resolve(import.meta.dirname, "../../../../plugins/scrobblers");

interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = "2026-01-01T00:00:00Z";
  yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
    ('00000000-0000-7000-8000-000000000001', 'QB9', 'QB9', ${now}, ${now})`;
  yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
    ('00000000-0000-7000-8000-000000000010', 'Nuit', 'Nuit', ${now}, ${now})`;
  yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, added_at, updated_at)
    VALUES (${TRACK_ID}, 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 2000,
      '/tmp/d.flac', 'flac', ${now}, ${now})`;
  yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
    (${TRACK_ID}, '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
});

const storedRows = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const connections = yield* sql`SELECT * FROM scrobble_connections`;
  const outbox = yield* sql`SELECT * FROM scrobble_outbox`;
  return { connections, outbox };
});

const createApp = async (options: { readonly root: string; readonly withPlugin: boolean }) => {
  const plugins = join(options.root, options.withPlugin ? "plugins" : "no-plugins");
  await mkdir(plugins, { recursive: true });
  if (options.withPlugin) await symlink(SUPPLIED_PLUGIN, join(plugins, "scrobblers"));
  const web = createWebHandler({
    filename: join(options.root, "sonar.db"),
    secret: "test-secret",
    plugins: await loadPlugins({
      directory: plugins,
      dataDir: options.root,
      logger: () => undefined,
    }),
    config: { scrobbleOffline: false },
  });
  return { handle: web.handler, dispose: web.dispose };
};

describe("plugin scrobble services", () => {
  let root = "";
  let app: Awaited<ReturnType<typeof createApp>>;
  let owner: Session;
  let closers: Array<() => Promise<void>> = [];

  const database = () => databaseLayer({ filename: join(root, "sonar.db") });

  const authenticate = async (input: { readonly path: string; readonly username: string }) => {
    const response = await app.handle(
      request("POST", input.path, {
        body: { username: input.username, password: "correct horse" },
      }),
    );
    return { cookie: sessionCookie(response), csrf: csrfOf(await readJson(response)) };
  };

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "sonar-scrobblers-"));
    await Effect.runPromise(Effect.provide(runMigrations, database()));
    await Effect.runPromise(Effect.provide(seed, database()));
    app = await createApp({ root, withPlugin: true });
    owner = await authenticate({ path: "/api/v1/auth/setup", username: "owner" });
  });

  afterEach(async () => {
    for (const close of closers) await close();
    closers = [];
    await app.dispose();
    await rm(root, { recursive: true, force: true });
  });

  const startService = async (options: { readonly hangs?: boolean } = {}) => {
    const submitted: Array<string> = [];
    const server = createServer((incoming, outgoing) => {
      incoming.resume();
      incoming.on("end", () => {
        const path = incoming.url ?? "";
        const known = incoming.headers.authorization === `Token ${TOKEN}`;
        if (path.endsWith("/submit-listens")) {
          submitted.push(path);
          if (options.hangs === true) return;
        }
        outgoing.writeHead(known ? 200 : 401, { "content-type": "application/json" });
        outgoing.end(JSON.stringify({ valid: known, user_name: "ada" }));
      });
    });
    await new Promise<void>((done) => {
      server.listen(0, "127.0.0.1", done);
    });
    closers.push(
      () =>
        new Promise((done) => {
          server.close(() => done());
          server.closeAllConnections();
        }),
    );
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    return { submitted, url: `http://127.0.0.1:${port}` };
  };

  const addMember = async (): Promise<Session> => {
    const created = await app.handle(
      request("POST", "/api/v1/users", {
        ...owner,
        body: { username: "member", password: "correct horse" },
      }),
    );
    expect(created.status).toBe(201);
    return authenticate({ path: "/api/v1/auth/login", username: "member" });
  };

  const connect = (input: {
    readonly session: Session;
    readonly id: string;
    readonly body: Readonly<Record<string, string>>;
  }) =>
    app.handle(
      request("PUT", `/api/v1/settings/scrobblers/scrobblers/${input.id}`, {
        ...input.session,
        body: input.body,
      }),
    );

  const disconnect = (session: Session, id: string) =>
    app.handle(request("DELETE", `/api/v1/settings/scrobblers/scrobblers/${id}`, session));

  const services = async (session: Session) => {
    const response = await app.handle(
      request("GET", "/api/v1/settings/scrobblers", { cookie: session.cookie }),
    );
    expect(response.status).toBe(200);
    return asRecordArray((await readJson(response))["items"]);
  };

  const service = async (session: Session, id: string) =>
    (await services(session)).find((entry) => entry["scrobblerId"] === id);

  const enable = (session: Session) =>
    app.handle(
      request("PATCH", "/api/v1/settings/scrobbling", { ...session, body: { enabled: true } }),
    );

  const play = async (session: Session) => {
    const response = await app.handle(
      request("POST", "/api/v1/scrobbles", {
        ...session,
        body: {
          trackId: TRACK_ID,
          playedAt: "2026-01-01T00:00:00Z",
          durationPlayedMs: 2000,
          source: "pwa",
        },
      }),
    );
    expect(response.status).toBe(201);
  };

  test("lists the services of the supplied plugin and needs a session", async () => {
    expect((await app.handle(request("GET", "/api/v1/settings/scrobblers"))).status).toBe(401);
    expect((await services(owner)).map((entry) => entry["scrobblerId"])).toEqual([
      "librefm",
      "rocksky",
      "maloja",
      "koito",
      "listenbrainz-compatible",
    ]);
    expect(await service(owner, "maloja")).toMatchObject({
      pluginId: "scrobblers",
      fields: ["token"],
      selfHosted: true,
      address: null,
      available: true,
      connected: false,
      username: null,
      pendingScrobbles: 0,
    });
  });

  test("connects, encrypts the token and never returns it", async () => {
    const fake = await startService();
    const response = await connect({
      session: owner,
      id: "maloja",
      body: { address: `${fake.url}/`, token: TOKEN },
    });
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(TOKEN);
    expect(JSON.parse(text)).toMatchObject({
      connected: true,
      username: "ada",
      address: fake.url,
    });
    expect(JSON.stringify(await services(owner))).not.toContain(TOKEN);
    const stored = await Effect.runPromise(Effect.provide(storedRows, database()));
    expect(stored.connections).toHaveLength(1);
    expect(JSON.stringify(stored)).not.toContain(TOKEN);
  });

  test("explains each refusal and stores nothing", async () => {
    const fake = await startService();
    const cases = [
      { id: "maloja", body: { address: fake.url, token: "bad" }, code: "scrobbler_refused" },
      {
        id: "maloja",
        body: { address: "http://127.0.0.1:1", token: TOKEN },
        code: "scrobbler_unreachable",
      },
      {
        id: "maloja",
        body: { address: "http://example.com", token: TOKEN },
        code: "invalid_address",
      },
      { id: "maloja", body: { token: TOKEN }, code: "scrobbler_address_required" },
      { id: "maloja", body: { address: fake.url }, code: "invalid_body" },
      { id: "rocksky", body: { address: fake.url, token: TOKEN }, code: "invalid_body" },
      { id: "maloja", body: { address: fake.url, token: TOKEN, extra: "x" }, code: "invalid_body" },
    ];
    for (const { id, body, code } of cases) {
      const response = await connect({ session: owner, id, body });
      expect(response.status).toBe(422);
      expect(await readJson(response)).toMatchObject({ code });
    }
    const unknown = await connect({ session: owner, id: "nope", body: { token: TOKEN } });
    expect(unknown.status).toBe(404);
    expect((await disconnect(owner, "maloja")).status).toBe(404);
    const stored = await Effect.runPromise(Effect.provide(storedRows, database()));
    expect(stored.connections).toHaveLength(0);
  });

  test("lets a member use the owner's address but not choose one", async () => {
    const fake = await startService();
    const member = await addMember();
    const chosen = await connect({
      session: member,
      id: "koito",
      body: { address: fake.url, token: TOKEN },
    });
    expect(chosen.status).toBe(403);
    expect(await readJson(chosen)).toMatchObject({ code: "address_owner_only" });

    await connect({ session: owner, id: "koito", body: { address: fake.url, token: TOKEN } });
    expect(await service(member, "koito")).toMatchObject({ address: fake.url, connected: false });
    const shared = await connect({ session: member, id: "koito", body: { token: TOKEN } });
    expect(shared.status).toBe(200);
    expect((await disconnect(member, "koito")).status).toBe(204);
    expect(await service(owner, "koito")).toMatchObject({ connected: true });
  });

  test("lets a member renew a token after the owner left the service", async () => {
    const fake = await startService();
    const member = await addMember();
    await connect({ session: owner, id: "koito", body: { address: fake.url, token: TOKEN } });
    await connect({ session: member, id: "koito", body: { token: TOKEN } });
    expect((await disconnect(owner, "koito")).status).toBe(204);
    const renewed = await connect({ session: member, id: "koito", body: { token: TOKEN } });
    expect(renewed.status).toBe(200);
    expect(await readJson(renewed)).toMatchObject({ address: fake.url, connected: true });
  });

  test("rejects unexpected credential fields for a service", async () => {
    const fake = await startService();
    const response = await connect({
      session: owner,
      id: "koito",
      body: { address: fake.url, token: TOKEN, password: "extra" },
    });
    expect(response.status).toBe(422);
    expect(await readJson(response)).toMatchObject({ code: "invalid_body" });
  });

  test("reconnecting during a send does not send the play twice", async () => {
    const silent = await startService({ hangs: true });
    const body = { address: silent.url, token: TOKEN };
    await connect({ session: owner, id: "koito", body });
    await enable(owner);
    await play(owner);
    await expect.poll(() => silent.submitted.length, { timeout: 5_000 }).toBe(1);
    const before = await Effect.runPromise(Effect.provide(storedRows, database()));
    expect((await connect({ session: owner, id: "koito", body })).status).toBe(200);
    const after = await Effect.runPromise(Effect.provide(storedRows, database()));
    expect(after.outbox).toEqual(before.outbox);
  });

  test("reconnecting retries at once a play the service had refused", async () => {
    const fake = await startService();
    const body = { address: fake.url, token: TOKEN };
    await connect({ session: owner, id: "koito", body });
    await enable(owner);
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source, created_at)
            SELECT '00000000-0000-7000-8000-000000000200', id, ${TRACK_ID},
              '2026-01-01T00:00:00Z', 2000, 'pwa', '2026-01-01T00:00:00Z' FROM users`;
          yield* sql`INSERT INTO scrobble_outbox (play_id, service, attempts, next_attempt_at, last_error)
            VALUES ('00000000-0000-7000-8000-000000000200', 'scrobblers/koito', 1,
              '2999-01-01T00:00:00Z', 'refused')`;
        }),
        database(),
      ),
    );
    expect((await connect({ session: owner, id: "koito", body })).status).toBe(200);
    await play(owner);
    await expect.poll(() => fake.submitted.length, { timeout: 5_000 }).toBe(2);
  });

  test("sends plays only while scrobbling is on", async () => {
    const fake = await startService();
    await connect({ session: owner, id: "koito", body: { address: fake.url, token: TOKEN } });
    await play(owner);
    expect(await service(owner, "koito")).toMatchObject({ pendingScrobbles: 0 });
    expect(fake.submitted).toEqual([]);

    await enable(owner);
    await play(owner);
    await expect.poll(() => fake.submitted.length, { timeout: 5_000 }).toBe(1);
    await expect
      .poll(async () => (await service(owner, "koito"))?.["pendingScrobbles"], { timeout: 5_000 })
      .toBe(0);
    const stored = await Effect.runPromise(Effect.provide(storedRows, database()));
    expect(stored.outbox).toMatchObject([{ service: "scrobblers/koito", attempts: 1 }]);
  });

  test("a silent service does not hold back the others, and leaving drops its queue", async () => {
    const silent = await startService({ hangs: true });
    const healthy = await startService();
    await connect({ session: owner, id: "koito", body: { address: silent.url, token: TOKEN } });
    await connect({ session: owner, id: "maloja", body: { address: healthy.url, token: TOKEN } });
    await enable(owner);
    await play(owner);
    await expect.poll(() => healthy.submitted.length, { timeout: 5_000 }).toBe(1);
    expect(await service(owner, "koito")).toMatchObject({ pendingScrobbles: 1 });

    expect((await disconnect(owner, "koito")).status).toBe(204);
    expect(await service(owner, "koito")).toMatchObject({ connected: false, pendingScrobbles: 0 });
    const stored = await Effect.runPromise(Effect.provide(storedRows, database()));
    expect(stored.outbox).toMatchObject([{ service: "scrobblers/maloja" }]);
  });

  test("a service whose plugin is gone can still be disconnected", async () => {
    const fake = await startService();
    await connect({ session: owner, id: "koito", body: { address: fake.url, token: TOKEN } });
    await app.dispose();
    app = await createApp({ root, withPlugin: false });
    expect(await services(owner)).toMatchObject([
      { scrobblerId: "koito", available: false, connected: true },
    ]);
    expect((await disconnect(owner, "koito")).status).toBe(204);
    expect(await services(owner)).toEqual([]);
  });

  test("exposes lastError on scrobbling/scrobblers and retries pending plays on demand", async () => {
    const fake = await startService();
    await connect({ session: owner, id: "koito", body: { address: fake.url, token: TOKEN } });
    await enable(owner);
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source, created_at)
            SELECT '00000000-0000-7000-8000-000000000201', id, ${TRACK_ID},
              '2026-01-02T00:00:00Z', 2000, 'pwa', '2026-01-02T00:00:00Z' FROM users`;
          yield* sql`INSERT INTO scrobble_outbox (play_id, service, attempts, next_attempt_at, last_error)
            VALUES ('00000000-0000-7000-8000-000000000201', 'scrobblers/koito', 1,
              '2999-01-01T00:00:00Z', 'HTTP 502 upstream')`;
        }),
        database(),
      ),
    );

    const statusBefore = await app.handle(
      request("GET", "/api/v1/settings/scrobbling", { cookie: owner.cookie }),
    );
    expect(await readJson(statusBefore)).toMatchObject({
      pendingScrobbles: 1,
      lastError: "HTTP 502 upstream",
    });
    expect(await service(owner, "koito")).toMatchObject({
      pendingScrobbles: 1,
      lastError: "HTTP 502 upstream",
    });

    const retried = await app.handle(
      request("POST", "/api/v1/settings/scrobbling/retry", {
        cookie: owner.cookie,
        csrf: owner.csrf,
      }),
    );
    expect(retried.status).toBe(200);
    expect(await readJson(retried)).toEqual({ delivered: 1, failed: 0 });
    expect(fake.submitted.length).toBe(1);

    const statusAfter = await app.handle(
      request("GET", "/api/v1/settings/scrobbling", { cookie: owner.cookie }),
    );
    expect(await readJson(statusAfter)).toMatchObject({
      pendingScrobbles: 0,
      lastError: null,
    });
    expect(await service(owner, "koito")).toMatchObject({
      pendingScrobbles: 0,
      lastError: null,
    });

    const withoutCsrf = await app.handle(
      request("POST", "/api/v1/settings/scrobbling/retry", { cookie: owner.cookie }),
    );
    expect(withoutCsrf.status).toBe(403);
  });
});
