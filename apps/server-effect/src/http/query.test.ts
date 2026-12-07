import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { hashPassword } from "../auth/password.ts";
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

const seed = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000001', 'QB9', 'QB9', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', 2023, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO album_artists (album_id, artist_id, position, role) VALUES
      ('00000000-0000-7000-8000-000000000010', '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, added_at, updated_at, release_date)
      VALUES
      ('00000000-0000-7000-8000-000000000100', 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 1, 1000, '/tmp/q1.flac', 'flac', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2023-05-21'),
      ('00000000-0000-7000-8000-000000000101', 'Soleil', '00000000-0000-7000-8000-000000000010', 2, 2000, '/tmp/q2.flac', 'flac', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z', '2023-05-21')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      ('00000000-0000-7000-8000-000000000100', '00000000-0000-7000-8000-000000000001', 0, 'primary'),
      ('00000000-0000-7000-8000-000000000101', '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
    yield* sql`INSERT INTO tags (id, facet_id, slug, name, created_at) VALUES
      ('00000000-0000-7000-8000-000000000201', 'fct_genre', 'rap', 'Rap', '2026-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000202', 'fct_genre', 'rap-fr', 'Rap FR', '2026-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000203', 'fct_contexte', 'soiree', 'Soirée', '2026-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000204', 'fct_energie', 'energie-3', '3', '2026-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000205', 'fct_energie', 'energie-5', '5', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tag_parents (child_id, parent_id) VALUES
      ('00000000-0000-7000-8000-000000000202', '00000000-0000-7000-8000-000000000201')`;
    yield* sql`INSERT INTO track_tags (track_id, tag_id, source, confidence, created_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000100', '00000000-0000-7000-8000-000000000202', 'manual', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000100', '00000000-0000-7000-8000-000000000203', 'manual', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO album_tags (album_id, tag_id, source, confidence, created_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', '00000000-0000-7000-8000-000000000201', 'manual', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO album_tags (album_id, tag_id, value_num, source, confidence, created_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', '00000000-0000-7000-8000-000000000205', 5, 'manual', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_tags (track_id, tag_id, value_num, source, confidence, created_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000100', '00000000-0000-7000-8000-000000000204', 3, 'manual', 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
  });

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-query-${randomUUID()}.db`);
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

describe("query DSL", () => {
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

  const run = async (query: string, session: Pick<TestApp, "cookie" | "csrf"> = app) => {
    const response = await app.handle(
      request("POST", "/api/v1/query", {
        cookie: session.cookie,
        csrf: session.csrf,
        body: { query },
      }),
    );
    return { status: response.status, body: await readJson(response) };
  };

  const titles = (body: Record<string, unknown>): ReadonlyArray<unknown> =>
    (body["items"] as ReadonlyArray<Record<string, unknown>>).map((track) => track["title"]);

  test("matches tags with parent substitution and inheritance", async () => {
    const rap = await run("genre:rap");
    expect(rap.status).toBe(200);
    expect(titles(rap.body)).toEqual(expect.arrayContaining(["Nuit Blanche", "Soleil"]));

    const rapFr = await run("genre:rap-fr");
    expect(titles(rapFr.body)).toEqual(["Nuit Blanche"]);

    const party = await run("contexte:soiree");
    expect(titles(party.body)).toEqual(["Nuit Blanche"]);

    const negated = await run("-genre:rap-fr");
    expect(titles(negated.body)).toEqual(["Soleil"]);
  });

  test("applies scalar precedence in queries", async () => {
    const high = await run("energie>=4");
    expect(titles(high.body)).toEqual(["Soleil"]);

    const low = await run("energie:3");
    expect(titles(low.body)).toEqual(["Nuit Blanche"]);
  });

  test("supports text, dates, special filters and directives", async () => {
    const text = await run("title:Soleil");
    expect(titles(text.body)).toEqual(["Soleil"]);

    const dated = await run("added>=2026-01-01");
    expect(titles(dated.body)).toEqual(expect.arrayContaining(["Nuit Blanche", "Soleil"]));

    const untagged = await run("special:untagged");
    expect(titles(untagged.body)).toEqual([]);

    const directed = await run("genre:rap sort:title limit:1");
    expect((directed.body["items"] as ReadonlyArray<unknown>).length).toBe(1);
    expect(directed.body["sort"]).toBe("title");

    const range = await run("energie:1..3");
    expect(titles(range.body)).toEqual(["Nuit Blanche"]);
  });

  test("keeps favorite mutations, reads and queries private to each account", async () => {
    const passwordHash = await Effect.runPromise(hashPassword("member-password"));
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
          VALUES ('00000000-0000-7000-8000-00000000aaaa', 'member', 'Member', ${passwordHash}, 'member', '2026-01-01T00:00:00Z')`;
      }).pipe(Effect.provide(databaseLayer({ filename: app.filename }))),
    );
    const login = await app.handle(
      request("POST", "/api/v1/auth/login", {
        body: { username: "member", password: "member-password" },
      }),
    );
    expect(login.status).toBe(200);
    const member = {
      cookie:
        login.headers
          .getSetCookie()
          .find((value) => value.startsWith("sonar_session="))
          ?.split(";")[0] ?? "",
      csrf: String((await readJson(login))["csrfToken"]),
    };
    const path = "/api/v1/tracks/00000000-0000-7000-8000-000000000100";
    const favorite = async (session: Pick<TestApp, "cookie">) =>
      (await readJson(await app.handle(request("GET", path, session))))["favorite"];
    expect(await favorite(member)).toBe(false);
    expect((await app.handle(request("PUT", `${path}/favorite`, member))).status).toBe(204);
    expect(await favorite(member)).toBe(true);
    expect(await favorite(app)).toBe(false);
    const memberQuery = await run("special:favorite", member);
    expect(memberQuery.status).toBe(200);
    expect(titles(memberQuery.body)).toEqual(["Nuit Blanche"]);
    expect(memberQuery.body["items"]).toMatchObject([{ favorite: true }]);
    expect(titles((await run("special:favorite")).body)).toEqual([]);
    expect((await app.handle(request("DELETE", `${path}/favorite`, app))).status).toBe(204);
    expect(await favorite(member)).toBe(true);
    expect((await app.handle(request("DELETE", `${path}/favorite`, member))).status).toBe(204);
    expect(await favorite(member)).toBe(false);
  });

  test("rejects invalid queries with a position", async () => {
    const unknown = await run("bogus:1");
    expect(unknown.status).toBe(422);
    expect(unknown.body["code"]).toBe("invalid_query");
    expect(String(unknown.body["detail"])).toContain("position");

    const downloaded = await run("genre:rap special:downloaded");
    expect(downloaded.status).toBe(422);
    expect(downloaded.body).toMatchObject({ code: "invalid_query", position: 10 });

    const broken = await run("(genre:rap");
    expect(broken.status).toBe(422);

    const numeric = await run("bpm>abc");
    expect(numeric.status).toBe(422);
    expect(numeric.body["code"]).toBe("invalid_query");

    const range = await run("energie:1..x");
    expect(range.status).toBe(422);
  });

  test.each([
    ["special:favorite OR", 17],
    ["special:favorite AND", 17],
    ["AND special:favorite", 0],
    ["special:favorite AND OR special:missing", 21],
    ["(special:favorite OR)", 18],
    ["()", 0],
    ["special:favorite OR sort:title", 17],
    ["sort:title OR special:favorite", 11],
    ["limit:12junk", 0],
    ["limit:1.5", 0],
    ["limit:0", 0],
    ["limit:501", 0],
  ])("rejects malformed operand or limit %s", async (query, position) => {
    const result = await run(query);
    expect(result.status).toBe(422);
    expect(result.body).toMatchObject({ code: "invalid_query", position });
  });

  test.each([
    ["added-", "-addedAt"],
    ["artist+", "artist"],
    ["playcount-", "-playCount"],
  ])("accepts sort alias %s with existing sort semantics", async (alias, canonical) => {
    const aliased = await run(`sort:${alias}`);
    const existing = await run(`sort:${canonical}`);
    expect(aliased.status).toBe(200);
    expect(aliased.body["sort"]).toBe(canonical);
    expect(titles(aliased.body)).toEqual(titles(existing.body));
  });

  test("sorts by the primary credit, not the first name alphabetically", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
          ('00000000-0000-7000-8000-000000000003', 'Zola', 'Zola', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
          ('00000000-0000-7000-8000-000000000004', 'Aaron', 'Aaron', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
        yield* sql`INSERT INTO tracks (id, title, track_no, duration_ms, path, format, added_at, updated_at) VALUES
          ('00000000-0000-7000-8000-000000000200', 'Feu', 1, 1000, '/tmp/q3.flac', 'flac', '2026-01-03T00:00:00Z', '2026-01-03T00:00:00Z')`;
        yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
          ('00000000-0000-7000-8000-000000000200', '00000000-0000-7000-8000-000000000003', 0, 'primary'),
          ('00000000-0000-7000-8000-000000000200', '00000000-0000-7000-8000-000000000004', 1, 'featured')`;
      }).pipe(Effect.provide(databaseLayer({ filename: app.filename }))),
    );

    const ascending = await run("sort:artist");
    expect(titles(ascending.body).at(-1)).toBe("Feu");

    const descending = await run("sort:-artist");
    expect(titles(descending.body)[0]).toBe("Feu");
  });

  test("pages a tied sort without repeating or losing a track", async () => {
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        for (const index of Array.from({ length: 40 }, (_ignored, position) => position)) {
          yield* sql`INSERT INTO tracks (id, title, track_no, duration_ms, path, format, added_at, updated_at) VALUES
            (${`00000000-0000-7000-8000-${String(index).padStart(12, "0")}`}, 'Boucle', ${index}, 1000,
              ${`/tmp/qloop-${index}.flac`}, 'flac', '2026-03-01T00:00:00Z', '2026-03-01T00:00:00Z')`;
        }
      }).pipe(Effect.provide(databaseLayer({ filename: app.filename }))),
    );

    const page = async (offset: number) => {
      const response = await app.handle(
        request("POST", "/api/v1/query", {
          cookie: app.cookie,
          csrf: app.csrf,
          body: { query: "sort:addedAt", limit: 20, offset },
        }),
      );
      const body = await readJson(response);
      return (body["items"] as ReadonlyArray<Record<string, unknown>>).map((track) =>
        String(track["id"]),
      );
    };

    const collected = [...(await page(0)), ...(await page(20)), ...(await page(40))];
    expect(collected).toHaveLength(42);
    expect(new Set(collected).size).toBe(42);

    expect(await page(0)).toEqual(collected.slice(0, 20));
  });

  test("rejects new invalid views without hiding or changing a retired expression", async () => {
    const save = (name: string, query: string) =>
      app.handle(request("POST", "/api/v1/views", { ...app, body: { name, query } }));
    const invalid = await save("Must not persist", "genre:rap special:downloaded");
    expect(invalid.status).toBe(422);
    expect(await readJson(invalid)).toMatchObject({ code: "invalid_query", position: 10 });
    const valid = await save("Legacy", "genre:rap");
    expect(valid.status).toBe(201);
    const id = String((await readJson(valid))["id"]);
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE saved_views SET query = 'special:downloaded' WHERE id = ${id}`;
      }).pipe(Effect.provide(databaseLayer({ filename: app.filename }))),
    );

    const patch = (body: Record<string, unknown>) =>
      app.handle(request("PATCH", `/api/v1/views/${id}`, { ...app, body }));
    const renamed = await patch({ name: "Renamed", query: "special:downloaded" });
    expect(renamed.status).toBe(200);
    expect(await readJson(renamed)).toMatchObject({ name: "Renamed", query: "special:downloaded" });
    const rejected = await patch({ name: "Must not persist", query: "limit:12junk" });
    expect(rejected.status).toBe(422);
    expect(await readJson(rejected)).toMatchObject({ code: "invalid_query", position: 0 });
    const list = await app.handle(request("GET", "/api/v1/views", app));
    expect(await readJson(list)).toMatchObject({
      total: 1,
      items: [{ name: "Renamed", query: "special:downloaded" }],
    });

    const repaired = await patch({ query: "special:favorite" });
    expect(repaired.status).toBe(200);
    expect(await readJson(repaired)).toMatchObject({ name: "Renamed", query: "special:favorite" });
  });

  test("saves and reuses views", async () => {
    const created = await app.handle(
      request("POST", "/api/v1/views", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { name: "Rap FR soirée", query: "genre:rap-fr contexte:soiree" },
      }),
    );
    expect(created.status).toBe(201);
    const view = await readJson(created);

    const list = await app.handle(request("GET", "/api/v1/views", { cookie: app.cookie }));
    expect((await readJson(list))["total"]).toBe(1);

    const removed = await app.handle(
      request("DELETE", `/api/v1/views/${String(view["id"])}`, {
        cookie: app.cookie,
        csrf: app.csrf,
      }),
    );
    expect(removed.status).toBe(204);
  });
});
