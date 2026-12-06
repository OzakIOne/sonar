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

const TRACK_ID = "00000000-0000-7000-8000-000000000301";
const ALBUM_ID = "00000000-0000-7000-8000-000000000311";

const req = (
  method: string,
  path: string,
  options: { cookie?: string; csrf?: string; body?: unknown } = {},
): Request => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.csrf !== undefined) headers["x-sonar-csrf"] = options.csrf;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://sonar.test${path}`, init);
};

const readStringField = (value: unknown, field: string): string => {
  if (typeof value !== "object" || value === null || !(field in value)) return "";
  const candidate = Reflect.get(value, field);
  return typeof candidate === "string" ? candidate : "";
};

describe("public share links & Open Graph HTML", () => {
  let filename = "";
  let cookie = "";
  let csrf = "";
  let handle: (request: Request) => Promise<Response>;
  let dispose: () => Promise<void>;

  beforeEach(async () => {
    filename = join(tmpdir(), `sonar-shares-${randomUUID()}.db`);
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        const now = "2026-01-01T00:00:00.000Z";
        yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
          VALUES ('00000000-0000-7000-8000-000000000001', 'QB9', 'qb9', ${now}, ${now})`;
        yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at)
          VALUES (${ALBUM_ID}, 'Nuit <script>alert(1)</script>', 'nuit', 2025, ${now}, ${now})`;
        yield* sql`INSERT INTO album_artists (album_id, artist_id, position, role)
          VALUES (${ALBUM_ID}, '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
        yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, size_bytes, added_at, updated_at)
          VALUES (${TRACK_ID}, 'Aube', ${ALBUM_ID}, 1, 215000, '/lib/aube.flac', 'flac', 1000, ${now}, ${now})`;
        yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role)
          VALUES (${TRACK_ID}, '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );
    const built = createWebHandler({ filename, secret: "shares-secret" });
    handle = built.handler;
    dispose = built.dispose;
    const setup = await handle(
      req("POST", "/api/v1/auth/setup", {
        body: { username: "owner", displayName: "Owner", password: "correct horse" },
      }),
    );
    cookie = (setup.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    csrf = readStringField(await setup.json(), "csrfToken");
  });

  afterEach(async () => {
    await dispose();
    await rm(filename, { force: true });
    await rm(`${filename}-wal`, { force: true });
    await rm(`${filename}-shm`, { force: true });
  });

  test("enforces auth, CSRF, validation, and 404 on unknown targets", async () => {
    expect(
      (
        await handle(
          req("POST", "/api/v1/shares", { body: { targetType: "track", targetId: TRACK_ID } }),
        )
      ).status,
    ).toBe(401);

    expect(
      (
        await handle(
          req("POST", "/api/v1/shares", {
            cookie,
            body: { targetType: "track", targetId: TRACK_ID },
          }),
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await handle(
          req("POST", "/api/v1/shares", {
            cookie,
            csrf,
            body: { targetType: "track", targetId: TRACK_ID, expiresInDays: 999 },
          }),
        )
      ).status,
    ).toBe(422);

    expect(
      (
        await handle(
          req("POST", "/api/v1/shares", {
            cookie,
            csrf,
            body: { targetType: "track", targetId: "00000000-0000-7000-8000-000000000999" },
          }),
        )
      ).status,
    ).toBe(404);
  });

  test("creates album and playlist share links, serves Open Graph HTML with XSS escaping, and revokes cleanly", async () => {
    const albumShareResp = await handle(
      req("POST", "/api/v1/shares", {
        cookie,
        csrf,
        body: { targetType: "album", targetId: ALBUM_ID, expiresInDays: 7 },
      }),
    );
    expect(albumShareResp.status).toBe(201);
    const albumShare: unknown = await albumShareResp.json();
    const shareId = readStringField(albumShare, "id");
    const token = readStringField(albumShare, "token");
    expect(readStringField(albumShare, "path")).toBe(`/share/${token}`);

    const listResp = await handle(req("GET", "/api/v1/shares", { cookie }));
    expect(listResp.status).toBe(200);

    const publicJsonResp = await handle(req("GET", `/api/v1/public/shares/${token}`));
    expect(publicJsonResp.status).toBe(200);
    const publicJson: unknown = await publicJsonResp.json();
    expect(readStringField(publicJson, "targetType")).toBe("album");
    expect(readStringField(publicJson, "title")).toBe("Nuit <script>alert(1)</script>");

    const htmlResp = await handle(req("GET", `/share/${token}`));
    expect(htmlResp.status).toBe(200);
    expect(htmlResp.headers.get("content-type")).toContain("text/html");
    const html = await htmlResp.text();
    expect(html).toContain('property="og:type" content="music.album"');
    expect(html).toContain(
      'property="og:title" content="Nuit &lt;script&gt;alert(1)&lt;/script&gt;"',
    );
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("Aube");
    expect(html).toContain("3:35");

    const playlistResp = await handle(
      req("POST", "/api/v1/playlists", {
        cookie,
        csrf,
        body: { name: "Soirée", mode: "manual" },
      }),
    );
    const playlistId = readStringField(await playlistResp.json(), "id");
    await handle(
      req("POST", `/api/v1/playlists/${playlistId}/items`, {
        cookie,
        csrf,
        body: { trackId: TRACK_ID, origin: "manual" },
      }),
    );
    const plShareResp = await handle(
      req("POST", "/api/v1/shares", {
        cookie,
        csrf,
        body: { targetType: "playlist", targetId: playlistId },
      }),
    );
    expect(plShareResp.status).toBe(201);
    const plToken = readStringField(await plShareResp.json(), "token");
    const plHtml = await (await handle(req("GET", `/share/${plToken}`))).text();
    expect(plHtml).toContain('property="og:type" content="music.playlist"');
    expect(plHtml).toContain("Soirée");

    const delResp = await handle(req("DELETE", `/api/v1/shares/${shareId}`, { cookie, csrf }));
    expect(delResp.status).toBe(204);
    expect((await handle(req("GET", `/api/v1/public/shares/${token}`))).status).toBe(404);
    expect((await handle(req("GET", `/share/${token}`))).status).toBe(404);
  });

  test("shares tracks, rejects expired links, and ignores forwarded headers from an untrusted peer", async () => {
    const trackShareResp = await handle(
      req("POST", "/api/v1/shares", {
        cookie,
        csrf,
        body: { targetType: "track", targetId: TRACK_ID },
      }),
    );
    expect(trackShareResp.status).toBe(201);
    const trackToken = readStringField(await trackShareResp.json(), "token");

    const hostile = new Request(`http://sonar.test/share/${trackToken}`, {
      headers: {
        host: "sonar.test",
        "x-forwarded-for": "203.0.113.9",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "evil.com",
      },
    });
    const html = await (await handle(hostile)).text();
    expect(html).toContain('property="og:type" content="music.song"');
    expect(html).toContain(`property="og:url" content="http://sonar.test/share/${trackToken}"`);
    expect(html).not.toContain("evil.com");

    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE share_links SET expires_at = '2020-01-01T00:00:00.000Z' WHERE token = ${trackToken}`;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );
    expect((await handle(req("GET", `/api/v1/public/shares/${trackToken}`))).status).toBe(404);
    expect((await handle(req("GET", `/share/${trackToken}`))).status).toBe(404);
  });
});
