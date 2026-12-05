import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { hashPassword } from "../../auth/password.ts";
import { resetLoginAttempts } from "../../auth/service.ts";
import { serverConfigLayer } from "../../auth/server-config.ts";
import { databaseLayer } from "../../db/database.ts";
import { runMigrations } from "../../db/migrate.ts";
import { storeCover } from "../../media/service.ts";
import { insertUser } from "../../repositories/users.ts";
import { createWebHandler } from "../app.ts";
import { csrfOf, jsonRequest, readJsonObject, sessionCookie } from "../test-helpers.ts";

export const ids = {
  artist: "00000000-0000-7000-8000-000000000001",
  otherArtist: "00000000-0000-7000-8000-000000000002",
  album: "00000000-0000-7000-8000-000000000010",
  otherAlbum: "00000000-0000-7000-8000-000000000011",
  track: "00000000-0000-7000-8000-000000000100",
  secondTrack: "00000000-0000-7000-8000-000000000101",
  otherTrack: "00000000-0000-7000-8000-000000000102",
  genre: "00000000-0000-7000-8000-000000000200",
  member: "00000000-0000-7000-8000-000000000300",
} as const;

export interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

export interface SubsonicTestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly owner: Session;
  readonly member: Session;
  readonly audioSize: number;
  readonly dispose: () => Promise<void>;
}

const exec = (file: string, args: ReadonlyArray<string>): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], (error) => {
      if (error) reject(error);
      else resolve();
    });
  });

const login = async (
  handle: (request: Request) => Promise<Response>,
  input: { readonly path: string; readonly username: string; readonly password: string },
): Promise<Session> => {
  const response = await handle(
    jsonRequest("POST", input.path, {
      body: { username: input.username, password: input.password },
    }),
  );
  if (response.status !== 201 && response.status !== 200) {
    throw new Error(`${input.path} answered ${response.status}`);
  }
  return { cookie: sessionCookie(response), csrf: csrfOf(await readJsonObject(response)) };
};

export const createSubsonicTestApp = async (): Promise<SubsonicTestApp> => {
  resetLoginAttempts();
  const base = join(tmpdir(), `sonar-subsonic-${randomUUID()}`);
  const libraryDir = join(base, "library");
  const inboxDir = join(base, "inbox");
  const cacheDir = join(base, "cache");
  await mkdir(join(libraryDir, "QB9", "Nuit Blanche"), { recursive: true });
  await mkdir(inboxDir, { recursive: true });
  await mkdir(cacheDir, { recursive: true });
  const audioPath = join(libraryDir, "QB9", "Nuit Blanche", "01 Nuit Blanche.flac");
  const coverPath = join(base, "cover.jpg");
  await exec("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=2",
    "-c:a",
    "flac",
    "-y",
    audioPath,
  ]);
  await exec("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=red:s=256x256:d=1",
    "-frames:v",
    "1",
    "-y",
    coverPath,
  ]);
  const secondPath = join(libraryDir, "QB9", "Nuit Blanche", "02 Aube.flac");
  const otherPath = join(libraryDir, "QB9", "Nuit Blanche", "03 Boxe avec les mots.flac");
  await copyFile(audioPath, secondPath);
  await copyFile(audioPath, otherPath);
  const audioSize = readFileSync(audioPath).byteLength;
  const contentHash = createHash("sha256").update(readFileSync(audioPath)).digest("hex");
  const filename = join(base, "sonar.db");
  const memberHash = await Effect.runPromise(hashPassword("member horse"));
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-01-01T00:00:00Z";
        yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
          (${ids.artist}, 'QB9', 'QB9', ${at}, ${at}),
          (${ids.otherArtist}, 'Ärsenik', 'Arsenik', ${at}, ${at})`;
        yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at) VALUES
          (${ids.album}, 'Nuit Blanche', 'Nuit Blanche', 2023, ${at}, ${at}),
          (${ids.otherAlbum}, 'Quelques gouttes', 'Quelques gouttes', 1998, '2026-02-01T00:00:00Z', ${at})`;
        yield* sql`INSERT INTO album_artists (album_id, artist_id, position) VALUES
          (${ids.album}, ${ids.artist}, 0), (${ids.otherAlbum}, ${ids.otherArtist}, 0)`;
        yield* sql`INSERT INTO tracks (id, title, album_id, track_no, disc_no, duration_ms, path, format, content_hash, bit_rate, added_at, updated_at, size_bytes) VALUES
          (${ids.track}, 'Nuit Blanche', ${ids.album}, 1, 1, 2000, ${audioPath}, 'flac', ${contentHash}, 900000, ${at}, ${at}, ${audioSize}),
          (${ids.secondTrack}, 'Aube', ${ids.album}, 2, 1, 2000, ${secondPath}, 'flac', ${`${contentHash}-2`}, 900000, ${at}, ${at}, ${audioSize}),
          (${ids.otherTrack}, 'Boxe avec les mots', ${ids.otherAlbum}, 1, 1, 2000, ${otherPath}, 'flac', ${`${contentHash}-3`}, 900000, '2026-02-01T00:00:00Z', ${at}, ${audioSize})`;
        yield* sql`INSERT INTO track_artists (track_id, artist_id, position) VALUES
          (${ids.track}, ${ids.artist}, 0), (${ids.secondTrack}, ${ids.artist}, 0),
          (${ids.otherTrack}, ${ids.otherArtist}, 0)`;
        yield* sql`INSERT INTO tags (id, facet_id, slug, name, created_at) VALUES
          (${ids.genre}, 'fct_genre', 'rap-francais', 'Rap français', ${at})`;
        yield* sql`INSERT INTO album_tags (album_id, tag_id, created_at, updated_at) VALUES
          (${ids.otherAlbum}, ${ids.genre}, ${at}, ${at})`;
        yield* storeCover({
          albumId: ids.album,
          mime: "image/jpeg",
          data: new Uint8Array(readFileSync(coverPath)),
          cacheDir,
        });
      }),
      Layer.mergeAll(
        NodeFileSystem.layer,
        databaseLayer({ filename }),
        serverConfigLayer({ libraryDir, inboxDir, cacheDir }),
      ),
    ),
  );
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: { libraryDir, inboxDir, cacheDir, lyricsOffline: true, scrobbleOffline: true },
  });
  const owner = await login(web.handler, {
    path: "/api/v1/auth/setup",
    username: "owner",
    password: "correct horse",
  });
  await Effect.runPromise(
    Effect.provide(
      insertUser({
        id: ids.member,
        username: "member",
        displayName: "Member",
        passwordHash: memberHash,
        role: "member",
        createdAt: "2026-01-01T00:00:00Z",
      }),
      databaseLayer({ filename }),
    ),
  );
  const member = await login(web.handler, {
    path: "/api/v1/auth/login",
    username: "member",
    password: "member horse",
  });
  return {
    handle: web.handler,
    owner,
    member,
    audioSize,
    dispose: async () => {
      await web.dispose();
      await rm(base, { recursive: true, force: true });
    },
  };
};

export const rotateSubsonicPassword = async (
  app: SubsonicTestApp,
  session: Session,
): Promise<string> => {
  const response = await app.handle(
    jsonRequest("PUT", "/api/v1/settings/subsonic", {
      cookie: session.cookie,
      csrf: session.csrf,
    }),
  );
  if (response.status !== 200) throw new Error(`rotate answered ${response.status}`);
  const password = (await readJsonObject(response))["password"];
  if (typeof password !== "string") throw new Error("missing password");
  return password;
};
