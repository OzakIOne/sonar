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

const TRACK_A = "00000000-0000-7000-8000-000000000100";
const TRACK_B = "00000000-0000-7000-8000-000000000101";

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
  options: { cookie?: string; csrf?: string; body?: unknown; ifUnmodifiedSince?: string } = {},
): Request => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.csrf !== undefined) headers["x-sonar-csrf"] = options.csrf;
  if (options.ifUnmodifiedSince !== undefined) {
    headers["if-unmodified-since"] = options.ifUnmodifiedSince;
  }
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://localhost${path}`, init);
};

const seed = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000001', 'QB9', 'QB9', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', 2023, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, added_at, updated_at)
      VALUES
      (${TRACK_A}, 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 1, 2000, '/tmp/p1.flac', 'flac', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      (${TRACK_B}, 'Soleil', '00000000-0000-7000-8000-000000000010', 2, 3000, '/tmp/p2.flac', 'flac', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      (${TRACK_A}, '00000000-0000-7000-8000-000000000001', 0, 'primary'),
      (${TRACK_B}, '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
    yield* sql`INSERT INTO tags (id, facet_id, slug, name, created_at) VALUES
      ('00000000-0000-7000-8000-000000000202', 'fct_genre', 'rap-fr', 'Rap FR', '2026-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000203', 'fct_contexte', 'soiree', 'Soirée', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_tags (track_id, tag_id, source, confidence, created_at, updated_at) VALUES
      (${TRACK_A}, '00000000-0000-7000-8000-000000000202', 'manual', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      (${TRACK_A}, '00000000-0000-7000-8000-000000000203', 'manual', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
  });

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-playlists-${randomUUID()}.db`);
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  await Effect.runPromise(Effect.provide(seed(), databaseLayer({ filename })));
  const web = createWebHandler({ filename, secret: "test-secret" });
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

describe("playlists", () => {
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

  const create = async (body: unknown) => {
    const response = await app.handle(request("POST", "/api/v1/playlists", { ...mutate(), body }));
    return { status: response.status, body: await readJson(response) };
  };

  test("creates a manual playlist with ordered items", async () => {
    const created = await create({
      name: "Ma liste",
      items: [{ trackId: TRACK_A }, { trackId: TRACK_B }],
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ itemCount: 2, durationMs: 5000, mode: "manual" });
    const playlistId = String(created.body["id"]);

    const items = await app.handle(request("GET", `/api/v1/playlists/${playlistId}/items`, auth()));
    const itemsBody = await readJson(items);
    expect(
      (itemsBody["items"] as ReadonlyArray<Record<string, unknown>>).map((item) => item["trackId"]),
    ).toEqual([TRACK_A, TRACK_B]);

    const pinned = await app.handle(
      request("POST", `/api/v1/playlists/${playlistId}/items`, {
        ...mutate(),
        body: { trackId: TRACK_B, origin: "pin" },
      }),
    );
    expect(pinned.status).toBe(422);
    expect(await readJson(pinned)).toMatchObject({ code: "invalid_playlist_mode" });
  });

  test("resolves an auto playlist from its rule", async () => {
    const created = await create({ name: "Auto", mode: "auto", rule: "genre:rap-fr" });
    expect(created.status).toBe(201);
    const playlistId = String(created.body["id"]);

    const resolved = await app.handle(
      request("POST", `/api/v1/playlists/${playlistId}/resolve`, mutate()),
    );
    const body = await readJson(resolved);
    expect(body["mode"]).toBe("auto");
    expect(body["itemCount"]).toBe(1);
    expect((body["items"] as ReadonlyArray<Record<string, unknown>>)[0]?.["trackId"]).toBe(TRACK_A);
  });

  test("applies pins and exclusions in hybrid mode", async () => {
    const created = await create({ name: "Hybride", mode: "hybrid", rule: "genre:rap-fr" });
    const playlistId = String(created.body["id"]);

    const pinned = await app.handle(
      request("POST", `/api/v1/playlists/${playlistId}/items`, {
        ...mutate(),
        body: { trackId: TRACK_B, origin: "pin" },
      }),
    );
    expect(pinned.status).toBe(201);

    const conflicting = await app.handle(
      request("POST", `/api/v1/playlists/${playlistId}/items`, {
        ...mutate(),
        body: { trackId: TRACK_B, origin: "exclusion" },
      }),
    );
    expect(conflicting.status).toBe(409);
    expect(await readJson(conflicting)).toMatchObject({ code: "conflicting_item" });

    const resolved = await app.handle(
      request("POST", `/api/v1/playlists/${playlistId}/resolve`, mutate()),
    );
    const items = (await readJson(resolved))["items"] as ReadonlyArray<Record<string, unknown>>;
    expect(items.map((item) => item["trackId"])).toEqual([TRACK_B, TRACK_A]);
    expect(items[0]?.["origin"]).toBe("pin");
  });

  test("adds a valid exclusion to an auto playlist", async () => {
    const created = await create({
      name: "Exclusions",
      mode: "auto",
      rule: "sort:title",
      sortHint: "manual",
    });
    const playlistId = String(created.body["id"]);

    const excluded = await app.handle(
      request("POST", `/api/v1/playlists/${playlistId}/items`, {
        ...mutate(),
        body: { trackId: TRACK_A, origin: "exclusion" },
      }),
    );
    expect(excluded.status).toBe(201);
    expect(await readJson(excluded)).toMatchObject({ trackId: TRACK_A, origin: "exclusion" });

    const resolved = await app.handle(
      request("POST", `/api/v1/playlists/${playlistId}/resolve`, mutate()),
    );
    const body = await readJson(resolved);
    const ids = (body["items"] as ReadonlyArray<Record<string, unknown>>).map(
      (item) => item["trackId"],
    );
    expect(ids).not.toContain(TRACK_A);
  });

  test("freezes a hybrid playlist into a manual copy", async () => {
    const created = await create({ name: "À geler", mode: "hybrid", rule: "genre:rap-fr" });
    const playlistId = String(created.body["id"]);

    const frozen = await app.handle(
      request("POST", `/api/v1/playlists/${playlistId}/freeze`, mutate()),
    );
    expect(frozen.status).toBe(200);
    const body = await readJson(frozen);
    expect(body).toMatchObject({ mode: "manual", rule: null, frozen: true, itemCount: 1 });

    const again = await app.handle(
      request("POST", `/api/v1/playlists/${playlistId}/freeze`, mutate()),
    );
    expect(again.status).toBe(200);
  });

  test("keeps metadata available and rolls back failed repairs of a retired rule", async () => {
    const created = await create({ name: "Legacy", mode: "auto", rule: "genre:rap-fr" });
    const valid = await create({ name: "Manual", items: [{ trackId: TRACK_A }] });
    expect(created.status).toBe(201);
    expect(valid.status).toBe(201);
    const id = String(created.body["id"]);
    const path = `/api/v1/playlists/${id}`;
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE playlists SET rule = 'special:downloaded' WHERE id = ${id}`;
      }).pipe(Effect.provide(databaseLayer({ filename: app.filename }))),
    );

    const collection = await app.handle(
      request("GET", "/api/v1/playlists?sort=-itemCount", auth()),
    );
    expect(collection.status).toBe(200);
    expect((await readJson(collection))["items"]).toMatchObject([
      { name: "Manual", itemCount: 1 },
      { name: "Legacy", itemCount: 0, rule: "special:downloaded" },
    ]);
    const detail = await app.handle(request("GET", path, auth()));
    expect(detail.status).toBe(200);
    expect(await readJson(detail)).toMatchObject({ name: "Legacy", rule: "special:downloaded" });
    const resolve = await app.handle(request("POST", `${path}/resolve`, mutate()));
    expect(resolve.status).toBe(422);
    expect(await readJson(resolve)).toMatchObject({ code: "invalid_query", position: 0 });

    const patch = (body: Record<string, unknown>) =>
      app.handle(request("PATCH", path, { ...mutate(), body }));
    const renamed = await patch({ name: "Renamed", rule: "special:downloaded" });
    expect(renamed.status).toBe(200);
    expect(await readJson(renamed)).toMatchObject({ name: "Renamed", rule: "special:downloaded" });
    const rejected = await patch({ name: "Must not persist", rule: "special:favorite OR" });
    expect(rejected.status).toBe(422);
    expect(await readJson(rejected)).toMatchObject({ code: "invalid_query", position: 17 });
    const after = await app.handle(request("GET", path, auth()));
    expect(await readJson(after)).toMatchObject({ name: "Renamed", rule: "special:downloaded" });

    const repaired = await patch({ rule: "genre:rap-fr" });
    expect(repaired.status).toBe(200);
    expect(await readJson(repaired)).toMatchObject({ rule: "genre:rap-fr", itemCount: 1 });
    expect((await app.handle(request("POST", `${path}/resolve`, mutate()))).status).toBe(200);
  });

  test("enforces HTTP-date preconditions on metadata and rule updates", async () => {
    const created = await create({ name: "Original", mode: "auto", rule: "genre:rap-fr" });
    expect(created.status).toBe(201);
    const path = `/api/v1/playlists/${String(created.body["id"])}`;
    const originalDate = new Date(String(created.body["updatedAt"]));
    const patch = (body: unknown, ifUnmodifiedSince?: string) =>
      app.handle(
        request("PATCH", path, {
          ...mutate(),
          body,
          ...(ifUnmodifiedSince !== undefined ? { ifUnmodifiedSince } : {}),
        }),
      );

    const stale = await patch(
      { name: "Stale", rule: "special:favorite" },
      new Date(originalDate.getTime() - 1_000).toUTCString(),
    );
    expect(stale.status).toBe(409);
    expect(await readJson(stale)).toMatchObject({ code: "stale_write" });
    const after = await app.handle(request("GET", path, auth()));
    expect(await readJson(after)).toMatchObject({
      name: "Original",
      rule: "genre:rap-fr",
      updatedAt: created.body["updatedAt"],
    });

    const fresh = await patch({ name: "Fresh" }, originalDate.toUTCString());
    expect(fresh.status).toBe(200);
    expect(await readJson(fresh)).toMatchObject({ name: "Fresh", rule: "genre:rap-fr" });
    const unconditional = await patch({ rule: "special:favorite" });
    expect(unconditional.status).toBe(200);
    expect(await readJson(unconditional)).toMatchObject({
      name: "Fresh",
      rule: "special:favorite",
    });
  });

  test("rejects invalid rules and unknown playlists", async () => {
    const invalid = await create({ name: "Cassée", mode: "auto", rule: "bogus:1" });
    expect(invalid.status).toBe(422);
    expect(invalid.body["code"]).toBe("invalid_query");

    const missing = await app.handle(
      request("GET", "/api/v1/playlists/00000000-0000-7000-8000-000000000999", auth()),
    );
    expect(missing.status).toBe(404);
  });

  test("lists, updates positions and deletes playlists", async () => {
    const first = await create({
      name: "B liste",
      items: [{ trackId: TRACK_A }, { trackId: TRACK_B }],
    });
    await create({ name: "A liste", mode: "auto", rule: "contexte:soiree" });
    const playlistId = String(first.body["id"]);

    const list = await app.handle(request("GET", "/api/v1/playlists?sort=name", auth()));
    const listBody = await readJson(list);
    expect(listBody["total"]).toBe(2);
    expect((listBody["items"] as ReadonlyArray<Record<string, unknown>>)[0]?.["name"]).toBe(
      "A liste",
    );

    const moved = await app.handle(
      request("PATCH", `/api/v1/playlists/${playlistId}/items/${TRACK_B}`, {
        ...mutate(),
        body: { position: -1 },
      }),
    );
    expect(moved.status).toBe(200);
    const items = await app.handle(
      request("GET", `/api/v1/playlists/${playlistId}/items?sort=position`, auth()),
    );
    const ids = ((await readJson(items))["items"] as ReadonlyArray<Record<string, unknown>>).map(
      (item) => item["trackId"],
    );
    expect(ids[0]).toBe(TRACK_B);

    const removed = await app.handle(
      request("DELETE", `/api/v1/playlists/${playlistId}`, mutate()),
    );
    expect(removed.status).toBe(204);
    const gone = await app.handle(request("GET", `/api/v1/playlists/${playlistId}`, auth()));
    expect(gone.status).toBe(404);
  });
});
