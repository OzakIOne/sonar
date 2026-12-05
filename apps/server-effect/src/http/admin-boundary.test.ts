import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { hashPassword } from "../auth/password.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { insertUser } from "../repositories/users.ts";
import { createWebHandler } from "./app.ts";
import {
  asStrictRecordArray,
  csrfOf,
  jsonRequest as request,
  readJsonObject,
  sessionCookie,
} from "./test-helpers.ts";

const trackId = "00000000-0000-7000-8000-000000000100";
const jobId = "00000000-0000-7000-8000-000000000200";
const acquisitionId = "00000000-0000-7000-8000-000000000300";
const importId = "00000000-0000-7000-8000-000000000400";
const memberPassword = "member password";

interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly directory: string;
  readonly owner: Session;
  readonly member: Session;
}

const makeAudio = (path: string): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(
      "ffmpeg",
      ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-y", path],
      (error) => {
        if (error) reject(error);
        else resolve();
      },
    );
  });

const seed = (input: { readonly audioPath: string; readonly ownerId: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const at = "2026-01-01T00:00:00Z";
    yield* sql`INSERT INTO tracks (id, title, duration_ms, path, format, added_at, updated_at, size_bytes)
      VALUES (${trackId}, 'Nuit Blanche', 1000, ${input.audioPath}, 'flac', ${at}, ${at}, 100)`;
    yield* sql`INSERT INTO jobs (id, kind, state, progress, created_at)
      VALUES (${jobId}, 'scan', 'succeeded', 1, ${at})`;
    yield* sql`INSERT INTO acquisition_requests
      (id, requested_by, provider, provider_id, title, status, progress, created_at, updated_at)
      VALUES (${acquisitionId}, ${input.ownerId}, 'local', 'secret-provider-id', 'Owner request', 'done', 1, ${at}, ${at})`;
    yield* sql`INSERT INTO imports (id, user_id, source, status, created_at, updated_at)
      VALUES (${importId}, ${input.ownerId}, 'ytmusic', 'succeeded', ${at}, ${at})`;
    const passwordHash = yield* hashPassword(memberPassword);
    yield* insertUser({
      id: randomUUID(),
      username: "lea",
      displayName: "Léa",
      passwordHash,
      role: "member",
      createdAt: at,
    });
  });

const sessionOf = async (response: Response): Promise<Session> => ({
  cookie: sessionCookie(response),
  csrf: csrfOf(await readJsonObject(response)),
});

const createApp = async (): Promise<TestApp> => {
  const directory = join(tmpdir(), `sonar-admin-boundary-${randomUUID()}`);
  await mkdir(directory, { recursive: true });
  const filename = join(directory, "sonar.db");
  const audioPath = join(directory, "track.flac");
  await makeAudio(audioPath);
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({ filename, secret: "test-secret" });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const setupBody = await readJsonObject(setup.clone());
  const ownerUser = setupBody["user"];
  const ownerId =
    typeof ownerUser === "object" && ownerUser !== null && "id" in ownerUser
      ? String(ownerUser.id)
      : "";
  const owner = await sessionOf(setup);
  await Effect.runPromise(
    Effect.provide(seed({ audioPath, ownerId }), databaseLayer({ filename })),
  );
  const login = await web.handler(
    request("POST", "/api/v1/auth/login", { body: { username: "lea", password: memberPassword } }),
  );
  return {
    handle: web.handler,
    dispose: web.dispose,
    directory,
    owner,
    member: await sessionOf(login),
  };
};

const adminReads = [
  "/api/v1/library/export",
  "/api/v1/jobs",
  `/api/v1/jobs/${jobId}`,
  "/api/v1/imports",
  `/api/v1/imports/${importId}`,
  "/api/v1/acquisition/requests",
  `/api/v1/acquisition/requests/${acquisitionId}`,
  "/api/v1/users",
  "/api/v1/cache",
];

const unknownTagId = "00000000-0000-7000-8000-000000000500";

const adminMutations = [
  { method: "POST", path: "/api/v1/library/scan", body: {} },
  {
    method: "POST",
    path: "/api/v1/acquisition/requests",
    body: { provider: "local", providerId: "member-request" },
  },
  { method: "POST", path: `/api/v1/acquisition/requests/${acquisitionId}/cancel`, body: undefined },
  { method: "DELETE", path: "/api/v1/cache", body: undefined },
  { method: "POST", path: "/api/v1/imports/ytmusic", body: { path: "takeout" } },
  { method: "POST", path: "/api/v1/tags", body: { facet: "genre", name: "Member tag" } },
  { method: "PATCH", path: `/api/v1/tags/${unknownTagId}`, body: { name: "Renamed" } },
  { method: "DELETE", path: `/api/v1/tags/${unknownTagId}`, body: undefined },
  { method: "POST", path: `/api/v1/tags/${unknownTagId}/aliases`, body: { alias: "alias" } },
  { method: "DELETE", path: `/api/v1/tags/${unknownTagId}/aliases/alias`, body: undefined },
  { method: "PUT", path: `/api/v1/tags/${unknownTagId}/parents`, body: { parentIds: [] } },
  { method: "PUT", path: `/api/v1/tracks/${trackId}/tags`, body: { tagIds: [] } },
  { method: "POST", path: "/api/v1/tags/bulk", body: { trackIds: [trackId], add: [], remove: [] } },
];

describe("admin read boundary", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    await rm(app.directory, { recursive: true, force: true });
  });

  test("admin reads answer 200 to the owner, 403 to a member and 401 without a session", async () => {
    for (const path of adminReads) {
      const owner = await app.handle(request("GET", path, { cookie: app.owner.cookie }));
      expect({ path, status: owner.status }).toEqual({ path, status: 200 });

      const member = await app.handle(request("GET", path, { cookie: app.member.cookie }));
      expect({ path, status: member.status }).toEqual({ path, status: 403 });
      const refusal = await member.text();
      expect(JSON.parse(refusal)).toMatchObject({ code: "forbidden" });
      for (const secret of [
        jobId,
        acquisitionId,
        importId,
        "secret-provider-id",
        "Owner request",
      ]) {
        expect(refusal).not.toContain(secret);
      }

      const anonymous = await app.handle(request("GET", path));
      expect({ path, status: anonymous.status }).toEqual({ path, status: 401 });
    }
  });

  test("admin mutations answer 403 to a member and change nothing", async () => {
    const before = await app.handle(request("GET", "/api/v1/jobs", { cookie: app.owner.cookie }));
    const jobsBefore = (await readJsonObject(before))["total"];
    for (const mutation of adminMutations) {
      const response = await app.handle(
        request(mutation.method, mutation.path, { ...app.member, body: mutation.body }),
      );
      const body = await readJsonObject(response);
      expect({ ...mutation, status: response.status, code: body["code"] }).toEqual({
        ...mutation,
        status: 403,
        code: "forbidden",
      });
    }
    const after = await app.handle(request("GET", "/api/v1/jobs", { cookie: app.owner.cookie }));
    expect((await readJsonObject(after))["total"]).toBe(jobsBefore);
    const requests = await app.handle(
      request("GET", "/api/v1/acquisition/requests", { cookie: app.owner.cookie }),
    );
    expect(await readJsonObject(requests)).toMatchObject({
      total: 1,
      items: [expect.objectContaining({ id: acquisitionId, status: "done" })],
    });
  });

  test("a member browses, streams and keeps private favorites, playlists and views", async () => {
    const owner = { cookie: app.owner.cookie, csrf: app.owner.csrf };
    const member = { cookie: app.member.cookie, csrf: app.member.csrf };
    const playlist = await app.handle(
      request("POST", "/api/v1/playlists", { ...owner, body: { name: "Owner mix" } }),
    );
    expect(playlist.status).toBe(201);
    const playlistId = String((await readJsonObject(playlist))["id"]);
    const view = await app.handle(
      request("POST", "/api/v1/views", {
        ...owner,
        body: { name: "Owner view", query: "special:favorite" },
      }),
    );
    expect(view.status).toBe(201);
    const favorite = await app.handle(request("PUT", `/api/v1/tracks/${trackId}/favorite`, member));
    expect(favorite.status).toBe(204);

    const tracks = await app.handle(request("GET", "/api/v1/tracks", member));
    expect(tracks.status).toBe(200);
    expect(asStrictRecordArray((await readJsonObject(tracks))["items"])).toEqual([
      expect.objectContaining({ id: trackId, favorite: true }),
    ]);
    const stream = await app.handle(request("GET", `/api/v1/stream/${trackId}`, member));
    expect(stream.status).toBe(200);
    expect((await stream.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const ownerTrack = await app.handle(request("GET", `/api/v1/tracks/${trackId}`, owner));
    expect(await readJsonObject(ownerTrack)).toMatchObject({ favorite: false });

    const memberPlaylists = await app.handle(request("GET", "/api/v1/playlists", member));
    expect(await readJsonObject(memberPlaylists)).toMatchObject({ total: 0, items: [] });
    const ownerPlaylist = await app.handle(
      request("GET", `/api/v1/playlists/${playlistId}`, member),
    );
    expect(ownerPlaylist.status).toBe(404);
    const memberViews = await app.handle(request("GET", "/api/v1/views", member));
    expect(await readJsonObject(memberViews)).toMatchObject({ total: 0, items: [] });

    const memberStats = await app.handle(request("GET", "/api/v1/library/stats", member));
    expect(await readJsonObject(memberStats)).toMatchObject({ tracks: 1, playlists: 0 });
    const ownerStats = await app.handle(request("GET", "/api/v1/library/stats", owner));
    expect(await readJsonObject(ownerStats)).toMatchObject({ tracks: 1, playlists: 1 });

    const ownerPlay = await app.handle(
      request("POST", "/api/v1/scrobbles", {
        ...owner,
        body: {
          trackId,
          playedAt: "2026-01-02T00:00:00Z",
          durationPlayedMs: 1000,
          source: "web",
        },
      }),
    );
    expect(ownerPlay.status).toBe(201);
    const memberPlays = await app.handle(request("GET", "/api/v1/scrobbles", member));
    expect(await readJsonObject(memberPlays)).toMatchObject({ total: 0 });
  });
});
