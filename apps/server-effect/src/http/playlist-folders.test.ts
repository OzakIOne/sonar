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
import {
  asRecordArray,
  csrfOf,
  jsonRequest as request,
  readJsonObject as readJson,
  sessionCookie,
} from "./test-helpers.ts";

interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly owner: Session;
}

const TRACK = "00000000-0000-7000-8000-000000000100";

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const at = "2026-01-01T00:00:00Z";
  yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at) VALUES
    ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', 2023, ${at}, ${at})`;
  yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, added_at, updated_at)
    VALUES (${TRACK}, 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 1, 2000, '/tmp/f1.flac', 'flac', ${at}, ${at})`;
  yield* sql`INSERT INTO tags (id, facet_id, slug, name, created_at) VALUES
    ('00000000-0000-7000-8000-000000000202', 'fct_genre', 'rap-fr', 'Rap FR', ${at})`;
  yield* sql`INSERT INTO track_tags (track_id, tag_id, source, confidence, created_at, updated_at) VALUES
    (${TRACK}, '00000000-0000-7000-8000-000000000202', 'manual', 1, ${at}, ${at})`;
});

const sessionOf = async (response: Response): Promise<Session> => ({
  cookie: sessionCookie(response),
  csrf: csrfOf(await readJson(response)),
});

const createApp = async (): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-playlist-folders-${randomUUID()}.db`);
  await Effect.runPromise(
    Effect.provide(Effect.andThen(runMigrations, seed), databaseLayer({ filename })),
  );
  const web = createWebHandler({ filename, secret: "test-secret" });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  return { handle: web.handler, dispose: web.dispose, filename, owner: await sessionOf(setup) };
};

const countRows = (filename: string, table: "playlist_folders" | "playlists") =>
  Effect.runPromise(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ total: number }>`SELECT COUNT(*) AS total FROM ${sql(table)}`;
      return rows[0]?.total ?? 0;
    }).pipe(Effect.provide(databaseLayer({ filename }))),
  );

describe("playlist folders", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    for (const suffix of ["", "-wal", "-shm"])
      await rm(`${app.filename}${suffix}`, { force: true });
  });

  const send = async (
    method: string,
    path: string,
    options: { readonly session?: Session; readonly body?: unknown } = {},
  ) => {
    const session = options.session ?? app.owner;
    const response = await app.handle(
      request(method, path, {
        cookie: session.cookie,
        ...(method === "GET" ? {} : { csrf: session.csrf }),
        ...(options.body === undefined ? {} : { body: options.body }),
      }),
    );
    return {
      status: response.status,
      body: response.status === 204 ? {} : await readJson(response),
    };
  };

  const createFolder = async (body: unknown, session?: Session) =>
    send("POST", "/api/v1/playlist-folders", { body, ...(session ? { session } : {}) });

  const createPlaylist = async (body: unknown, session?: Session) =>
    send("POST", "/api/v1/playlists", { body, ...(session ? { session } : {}) });

  test("creates, orders, renames and repositions folders", async () => {
    const first = await createFolder({ name: "  Soirées  " });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ name: "Soirées", position: 0, playlistCount: 0 });
    const second = await createFolder({ name: "Sport" });
    expect(second.body).toMatchObject({ position: 1 });
    const third = await createFolder({ name: "Avant tout", position: -1 });
    expect(third.body).toMatchObject({ position: -1 });

    const listed = await send("GET", "/api/v1/playlist-folders");
    expect(listed.body).toMatchObject({ total: 3, limit: 50, offset: 0 });
    expect(asRecordArray(listed.body["items"]).map((folder) => folder["name"])).toEqual([
      "Avant tout",
      "Soirées",
      "Sport",
    ]);

    const path = `/api/v1/playlist-folders/${String(second.body["id"])}`;
    const moved = await send("PATCH", path, { body: { position: -0.5, name: "Course" } });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ name: "Course", position: -0.5 });
    const reread = await send("GET", path);
    expect(reread.body).toMatchObject({ name: "Course", position: -0.5 });
    const reordered = await send("GET", "/api/v1/playlist-folders");
    expect(asRecordArray(reordered.body["items"]).map((folder) => folder["name"])).toEqual([
      "Avant tout",
      "Course",
      "Soirées",
    ]);
  });

  test("rejects invalid folder bodies and unknown folders", async () => {
    expect((await createFolder({ name: "   " })).body).toMatchObject({ code: "invalid_body" });
    expect((await createFolder({ name: "x".repeat(201) })).status).toBe(422);
    expect((await createFolder({ name: "Ok", color: "red" })).status).toBe(422);
    const folder = await createFolder({ name: "Ok" });
    const path = `/api/v1/playlist-folders/${String(folder.body["id"])}`;
    expect((await send("PATCH", path, { body: {} })).status).toBe(422);
    const unknown = `/api/v1/playlist-folders/${randomUUID()}`;
    expect((await send("GET", unknown)).body).toMatchObject({ code: "playlist_folder_not_found" });
    expect((await send("PATCH", unknown, { body: { name: "x" } })).status).toBe(404);
    expect((await send("DELETE", unknown)).status).toBe(404);

    const anonymous = await app.handle(request("GET", "/api/v1/playlist-folders"));
    expect(anonymous.status).toBe(401);
    const withoutCsrf = await app.handle(
      request("POST", "/api/v1/playlist-folders", {
        cookie: app.owner.cookie,
        body: { name: "x" },
      }),
    );
    expect(await readJson(withoutCsrf)).toMatchObject({ code: "csrf_missing" });
  });

  test("deleting a folder moves every kind of playlist back to the root", async () => {
    const folder = await createFolder({ name: "Rangement" });
    const folderId = String(folder.body["id"]);
    const manual = await createPlaylist({
      name: "Manuelle",
      folderId,
      items: [{ trackId: TRACK }],
    });
    expect(manual.body).toMatchObject({ folderId });
    const auto = await createPlaylist({ name: "Auto", mode: "auto", rule: "genre:rap-fr" });
    expect(auto.body).toMatchObject({ folderId: null });
    const autoPath = `/api/v1/playlists/${String(auto.body["id"])}`;
    const filed = await send("PATCH", autoPath, { body: { folderId } });
    expect(filed.body).toMatchObject({ folderId, itemCount: 1 });
    const frozen = await send("POST", `${autoPath}/freeze`);
    expect(frozen.body).toMatchObject({ folderId, frozen: true });
    expect((await send("GET", `/api/v1/playlist-folders/${folderId}`)).body).toMatchObject({
      playlistCount: 2,
    });

    const manualPath = `/api/v1/playlists/${String(manual.body["id"])}`;
    const before = await send("GET", manualPath);
    expect((await send("DELETE", `/api/v1/playlist-folders/${folderId}`)).status).toBe(204);

    const after = await send("GET", manualPath);
    expect(after.body).toEqual({ ...before.body, folderId: null });
    expect((await send("GET", autoPath)).body).toMatchObject({ folderId: null, itemCount: 1 });
    expect(await countRows(app.filename, "playlists")).toBe(2);
    const items = await send("GET", `${manualPath}/items`);
    expect(asRecordArray(items.body["items"]).map((item) => item["trackId"])).toEqual([TRACK]);
  });

  test("moves a playlist back to the root and refuses unknown folders", async () => {
    const folder = await createFolder({ name: "Dossier" });
    const folderId = String(folder.body["id"]);
    const playlist = await createPlaylist({ name: "Liste", folderId });
    const path = `/api/v1/playlists/${String(playlist.body["id"])}`;
    const root = await send("PATCH", path, { body: { folderId: null } });
    expect(root.body).toMatchObject({ folderId: null });
    const unknown = await send("PATCH", path, { body: { folderId: randomUUID() } });
    expect(unknown).toMatchObject({ status: 404, body: { code: "playlist_folder_not_found" } });
    const missing = await createPlaylist({ name: "Autre", folderId: randomUUID() });
    expect(missing.body).toMatchObject({ code: "playlist_folder_not_found" });
    const renamed = await send("PATCH", path, { body: { name: "Liste 2" } });
    expect(renamed.body).toMatchObject({ name: "Liste 2", folderId: null });
  });

  test("keeps folders private to each family account", async () => {
    const ownerFolder = await createFolder({ name: "Privé" });
    const ownerFolderId = String(ownerFolder.body["id"]);
    const member = await send("POST", "/api/v1/users", {
      body: { username: "lea", password: "first password" },
    });
    expect(member.status).toBe(201);
    const login = await app.handle(
      request("POST", "/api/v1/auth/login", {
        body: { username: "lea", password: "first password" },
      }),
    );
    const lea = await sessionOf(login);

    const listed = await send("GET", "/api/v1/playlist-folders", { session: lea });
    expect(listed.body).toMatchObject({ items: [], total: 0 });
    const ownerPath = `/api/v1/playlist-folders/${ownerFolderId}`;
    const ownerPlaylist = await createPlaylist({ name: "Rangée", folderId: ownerFolderId });
    const before = (await send("GET", ownerPath)).body;
    expect(before).toMatchObject({ name: "Privé", playlistCount: 1 });
    expect((await send("GET", ownerPath, { session: lea })).status).toBe(404);
    const renameAttempt = await send("PATCH", ownerPath, {
      session: lea,
      body: { name: "x", position: 9 },
    });
    expect(renameAttempt).toMatchObject({
      status: 404,
      body: { code: "playlist_folder_not_found" },
    });
    const deleteAttempt = await send("DELETE", ownerPath, { session: lea });
    expect(deleteAttempt).toMatchObject({
      status: 404,
      body: { code: "playlist_folder_not_found" },
    });
    expect((await send("GET", ownerPath)).body).toEqual(before);
    expect(
      (await send("GET", `/api/v1/playlists/${String(ownerPlaylist.body["id"])}`)).body,
    ).toMatchObject({ folderId: ownerFolderId });

    const leaPlaylist = await createPlaylist({ name: "Léa" }, lea);
    const leaPath = `/api/v1/playlists/${String(leaPlaylist.body["id"])}`;
    const intrusion = await send("PATCH", leaPath, {
      session: lea,
      body: { folderId: ownerFolderId },
    });
    expect(intrusion.body).toMatchObject({ code: "playlist_folder_not_found" });
    expect((await send("GET", leaPath, { session: lea })).body).toMatchObject({ folderId: null });
    expect((await send("GET", ownerPath)).body).toMatchObject({ name: "Privé", playlistCount: 1 });

    const leaFolder = await createFolder({ name: "À moi" }, lea);
    expect(leaFolder.status).toBe(201);
    expect(await countRows(app.filename, "playlist_folders")).toBe(2);
    expect((await send("DELETE", `/api/v1/users/${String(member.body["id"])}`)).status).toBe(204);
    expect(await countRows(app.filename, "playlist_folders")).toBe(1);
    expect((await send("GET", ownerPath)).status).toBe(200);
  });
});
