import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
  readonly csrf: string;
}

const TRACK_ID = "00000000-0000-7000-8000-000000000100";

const readJson = async (response: Response): Promise<Record<string, unknown>> => {
  const parsed: unknown = await response.json();
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("expected an object");
  }
  return Object.fromEntries(Object.entries(parsed));
};

const request = (
  method: string,
  path: string,
  options: { cookie?: string; csrf?: string; body?: unknown } = {},
): Request => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.csrf !== undefined) headers["x-sonar-csrf"] = options.csrf;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://localhost${path}`, init);
};

const seed = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000001', 'QB9', 'QB9', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, added_at, updated_at)
      VALUES (${TRACK_ID}, 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 2000, '/tmp/s.flac', 'flac',
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      (${TRACK_ID}, '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
  });

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-scrobble-${randomUUID()}.db`);
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  await Effect.runPromise(Effect.provide(seed(), databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: { scrobbleOffline: true },
  });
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

describe("scrobbling", () => {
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

  const auth = () => ({ cookie: app.cookie });
  const mutate = () => ({ cookie: app.cookie, csrf: app.csrf });

  const scrobble = (durationPlayedMs: number) =>
    app.handle(
      request("POST", "/api/v1/scrobbles", {
        ...mutate(),
        body: {
          trackId: TRACK_ID,
          playedAt: "2026-01-01T00:00:00Z",
          durationPlayedMs,
          source: "pwa",
        },
      }),
    );

  test("records plays and enforces the threshold", async () => {
    const below = await scrobble(500);
    expect(below.status).toBe(422);
    expect(await readJson(below)).toMatchObject({ code: "below_threshold" });

    const reached = await scrobble(1000);
    expect(reached.status).toBe(201);
    expect(await readJson(reached)).toMatchObject({ trackId: TRACK_ID, scrobbled: false });

    const listed = await app.handle(request("GET", "/api/v1/scrobbles", auth()));
    expect((await readJson(listed))["total"]).toBe(2);

    const sorted = await app.handle(
      request("GET", "/api/v1/scrobbles?sort=playedAt&limit=1", auth()),
    );
    expect(((await readJson(sorted))["items"] as ReadonlyArray<unknown>).length).toBe(1);

    const unknown = await app.handle(
      request("POST", "/api/v1/scrobbles", {
        ...mutate(),
        body: {
          trackId: "00000000-0000-7000-8000-000000000999",
          playedAt: "2026-01-01T00:00:00Z",
          durationPlayedMs: 1000,
          source: "web",
        },
      }),
    );
    expect(unknown.status).toBe(404);
  });

  test("stores the ListenBrainz token without ever returning it", async () => {
    const updated = await app.handle(
      request("PATCH", "/api/v1/settings/scrobbling", {
        ...mutate(),
        body: { enabled: true, listenbrainzToken: "lb-secret-token" },
      }),
    );
    expect(updated.status).toBe(200);
    const raw = JSON.stringify(await readJson(updated));
    expect(raw).not.toContain("lb-secret-token");
    const body = JSON.parse(raw) as Record<string, unknown>;
    expect(body).toMatchObject({
      enabled: true,
      listenbrainzConnected: true,
      lastfmConnected: false,
    });

    const scrobbled = await scrobble(1000);
    expect(scrobbled.status).toBe(201);
    const status = await app.handle(request("GET", "/api/v1/settings/scrobbling", auth()));
    expect(Number((await readJson(status))["pendingScrobbles"])).toBe(1);
  });

  test("clears the ListenBrainz token", async () => {
    await app.handle(
      request("PATCH", "/api/v1/settings/scrobbling", {
        ...mutate(),
        body: { enabled: true, listenbrainzToken: "tok" },
      }),
    );
    const cleared = await app.handle(
      request("PATCH", "/api/v1/settings/scrobbling", {
        ...mutate(),
        body: { listenbrainzToken: null },
      }),
    );
    expect((await readJson(cleared))["listenbrainzConnected"]).toBe(false);
  });

  test("reports Last.fm as unconfigured without keys", async () => {
    const start = await app.handle(request("POST", "/api/v1/lastfm/auth/start", mutate()));
    expect(start.status).toBe(503);
    expect(await readJson(start)).toMatchObject({ code: "lastfm_not_configured" });

    const finish = await app.handle(
      request("POST", "/api/v1/lastfm/auth/finish", { ...mutate(), body: { token: "abc" } }),
    );
    expect(finish.status).toBe(503);

    const disconnected = await app.handle(request("DELETE", "/api/v1/lastfm/connection", mutate()));
    expect(disconnected.status).toBe(204);
  });
});
