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
  options: { cookie?: string; body?: unknown; csrf?: string; auth?: boolean } = {},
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
    yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', 2023, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO album_artists (album_id, artist_id, position, role) VALUES
      ('00000000-0000-7000-8000-000000000010', '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, added_at, updated_at)
      VALUES ('00000000-0000-7000-8000-000000000100', 'Nuit Blanche',
        '00000000-0000-7000-8000-000000000010', 1, 1000, '/tmp/tag.flac', 'flac',
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      ('00000000-0000-7000-8000-000000000100', '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
  });

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-tags-${randomUUID()}.db`);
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

describe("tags API", () => {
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

  const createTag = async (body: unknown) =>
    app.handle(request("POST", "/api/v1/tags", { ...mutate(), body }));

  test("requires a session", async () => {
    const response = await app.handle(request("GET", "/api/v1/tags"));
    expect(response.status).toBe(401);
  });

  test("requires csrf on mutations", async () => {
    const response = await app.handle(
      request("POST", "/api/v1/tags", {
        cookie: app.cookie,
        body: { facet: "genre", slug: "rap", name: "Rap" },
      }),
    );
    expect(response.status).toBe(403);
  });

  test("exposes the nine seeded facets", async () => {
    const response = await app.handle(request("GET", "/api/v1/facets", auth()));
    const body = await readJson(response);
    const items = body["items"] as ReadonlyArray<Record<string, unknown>>;
    expect(items).toHaveLength(9);
    const genre = items.find((item) => item["name"] === "genre");
    expect(genre).toMatchObject({ valueType: "enum", multiValued: true });
  });

  test("creates tags, aliases and parents", async () => {
    const rap = await createTag({
      facet: "genre",
      slug: "rap",
      name: "Rap",
      aliases: ["rapmusique"],
    });
    expect(rap.status).toBe(201);
    const rapBody = await readJson(rap);
    expect(rapBody["aliases"]).toEqual(["rapmusique"]);

    const rapFr = await createTag({
      facet: "genre",
      slug: "rap-fr",
      name: "Rap FR",
      parents: [rapBody["id"]],
    });
    expect(rapFr.status).toBe(201);

    const soiree = await createTag({ facet: "contexte", slug: "soiree", name: "Soirée" });
    expect(soiree.status).toBe(201);

    const list = await app.handle(request("GET", "/api/v1/tags?facet=genre", auth()));
    expect((await readJson(list))["total"]).toBe(2);

    const byAlias = await app.handle(request("GET", "/api/v1/tags?q=rapmusique", auth()));
    expect((await readJson(byAlias))["total"]).toBe(1);

    const duplicate = await createTag({ facet: "genre", slug: "rap", name: "Rap bis" });
    expect(duplicate.status).toBe(409);
    expect(await readJson(duplicate)).toMatchObject({ code: "slug_conflict" });

    const cycle = await app.handle(
      request("PUT", `/api/v1/tags/${String(rapBody["id"])}/parents`, {
        ...mutate(),
        body: { parents: [String((await readJson(rapFr))["id"])] },
      }),
    );
    expect(cycle.status).toBe(409);
    expect(await readJson(cycle)).toMatchObject({ code: "parent_cycle" });
  });

  test("resolves assertions with precedence and inheritance", async () => {
    const rap = await readJson(await createTag({ facet: "genre", slug: "rap", name: "Rap" }));
    const rapFr = await readJson(
      await createTag({ facet: "genre", slug: "rap-fr", name: "Rap FR" }),
    );
    const energieTrack = await readJson(
      await createTag({ facet: "energie", slug: "energie-3", name: "3" }),
    );
    const energieAlbum = await readJson(
      await createTag({ facet: "energie", slug: "energie-5", name: "5" }),
    );

    await app.handle(
      request("PUT", "/api/v1/albums/00000000-0000-7000-8000-000000000010/tags", {
        ...mutate(),
        body: {
          assertions: [
            { tagId: rap["id"], value: null },
            { tagId: energieAlbum["id"], value: 5 },
          ],
        },
      }),
    );
    const written = await app.handle(
      request("PUT", "/api/v1/tracks/00000000-0000-7000-8000-000000000100/tags", {
        ...mutate(),
        body: {
          assertions: [
            { tagId: rapFr["id"], value: null },
            { tagId: energieTrack["id"], value: 3 },
          ],
        },
      }),
    );
    expect(written.status).toBe(200);

    const effective = await app.handle(
      request("GET", "/api/v1/tracks/00000000-0000-7000-8000-000000000100/tags", auth()),
    );
    const body = await readJson(effective);
    const items = body["items"] as ReadonlyArray<Record<string, unknown>>;
    const energieValues = items.filter((item) => {
      const tag = item["tag"] as Record<string, unknown>;
      return tag["facet"] === "energie";
    });
    expect(energieValues).toHaveLength(1);
    expect(energieValues[0]?.["value"]).toBe(3);
    const genres = items
      .filter((item) => (item["tag"] as Record<string, unknown>)["facet"] === "genre")
      .map((item) => (item["tag"] as Record<string, unknown>)["slug"]);
    expect(genres).toEqual(expect.arrayContaining(["rap-fr", "rap"]));

    const directOnly = await app.handle(
      request(
        "GET",
        "/api/v1/tracks/00000000-0000-7000-8000-000000000100/tags?includeInherited=false",
        auth(),
      ),
    );
    const directBody = await readJson(directOnly);
    expect((directBody["items"] as ReadonlyArray<unknown>).length).toBe(2);
  });

  test("replaces manual assertions and supports bulk", async () => {
    const soiree = await readJson(
      await createTag({ facet: "contexte", slug: "soiree", name: "Soirée" }),
    );
    const rap = await readJson(await createTag({ facet: "genre", slug: "rap", name: "Rap" }));

    const bulk = await app.handle(
      request("POST", "/api/v1/tags/bulk", {
        ...mutate(),
        body: {
          targets: [
            { type: "track", id: "00000000-0000-7000-8000-000000000100" },
            { type: "album", id: "00000000-0000-7000-8000-000000000010" },
          ],
          add: [soiree["id"], rap["id"]],
          remove: [],
        },
      }),
    );
    expect(await readJson(bulk)).toMatchObject({ updated: 2 });

    const cleared = await app.handle(
      request("PUT", "/api/v1/tracks/00000000-0000-7000-8000-000000000100/tags", {
        ...mutate(),
        body: { assertions: [] },
      }),
    );
    const clearedBody = await readJson(cleared);
    const items = clearedBody["items"] as ReadonlyArray<Record<string, unknown>>;
    expect(items.every((item) => item["inherited"] === true)).toBe(true);
    expect(items.length).toBeGreaterThan(0);
  });

  test("lists tracks effectively carrying a tag", async () => {
    const rap = await readJson(await createTag({ facet: "genre", slug: "rap", name: "Rap" }));
    await app.handle(
      request("PUT", "/api/v1/tracks/00000000-0000-7000-8000-000000000100/tags", {
        ...mutate(),
        body: { assertions: [{ tagId: rap["id"], value: null }] },
      }),
    );
    const listed = await app.handle(
      request("GET", `/api/v1/tags/${String(rap["id"])}/tracks`, auth()),
    );
    expect(listed.status).toBe(200);
    const body = await readJson(listed);
    expect(body["total"]).toBe(1);
    expect((body["items"] as ReadonlyArray<Record<string, unknown>>)[0]?.["title"]).toBe(
      "Nuit Blanche",
    );

    const missing = await app.handle(
      request("GET", "/api/v1/tags/00000000-0000-7000-8000-000000000999/tracks", auth()),
    );
    expect(missing.status).toBe(404);
  });

  test("deletes a tag and its assertions", async () => {
    const rap = await readJson(await createTag({ facet: "genre", slug: "rap", name: "Rap" }));
    await app.handle(
      request("PUT", "/api/v1/tracks/00000000-0000-7000-8000-000000000100/tags", {
        ...mutate(),
        body: { assertions: [{ tagId: rap["id"], value: null }] },
      }),
    );
    const removed = await app.handle(
      request("DELETE", `/api/v1/tags/${String(rap["id"])}`, mutate()),
    );
    expect(removed.status).toBe(204);
    const effective = await app.handle(
      request("GET", "/api/v1/tracks/00000000-0000-7000-8000-000000000100/tags", auth()),
    );
    expect((await readJson(effective))["total"]).toBe(0);
  });
});
