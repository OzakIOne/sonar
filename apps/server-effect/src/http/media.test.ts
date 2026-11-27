import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer } from "effect";
import { NodeFileSystem } from "@effect/platform-node";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { storeCover } from "../media/service.ts";
import { createWebHandler } from "./app.ts";

const exec = (file: string, args: ReadonlyArray<string>): Promise<unknown> =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout);
    });
  });

const base = join(tmpdir(), `sonar-media-${randomUUID()}`);

const request = (method: string, path: string, cookie?: string, range?: string): Request => {
  const headers: Record<string, string> = {};
  if (cookie !== undefined) headers["cookie"] = cookie;
  if (range !== undefined) headers["range"] = range;
  return new Request(`http://localhost${path}`, { method, headers });
};

const sessionCookie = (response: Response): string => {
  const cookies = response.headers.getSetCookie();
  const session = cookies.find((cookie) => cookie.startsWith("sonar_session="));
  if (session === undefined) throw new Error("missing sonar_session cookie");
  return session.split(";")[0] ?? "";
};

describe("media API", () => {
  let filename = "";
  let audioPath = "";
  let trackId = "";
  let cookie = "";
  let size = 0;
  let etag = "";
  let dispose: () => Promise<void>;

  beforeEach(async () => {
    await rm(base, { recursive: true, force: true });
    const libraryDir = join(base, "library");
    const inboxDir = join(base, "inbox");
    const cacheDir = join(base, "cache");
    await mkdir(libraryDir, { recursive: true });
    await mkdir(inboxDir, { recursive: true });
    await mkdir(cacheDir, { recursive: true });

    filename = join(base, "sonar.db");
    audioPath = join(libraryDir, "QB9 - Nuit Blanche", "01 Nuit Blanche.flac");
    await mkdir(join(libraryDir, "QB9 - Nuit Blanche"), { recursive: true });
    await exec("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=1",
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=64x64:d=1",
      "-map",
      "0:a",
      "-map",
      "1:v",
      "-c:a",
      "flac",
      "-c:v",
      "mjpeg",
      "-disposition:v",
      "attached_pic",
      "-metadata",
      "title=Nuit Blanche",
      "-metadata",
      "artist=QB9",
      "-metadata",
      "album=Nuit Blanche",
      "-metadata",
      "track=1",
      "-y",
      audioPath,
    ]);
    const coverPath = join(base, "cover.jpg");
    await exec("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=64x64:d=1",
      "-frames:v",
      "1",
      "-y",
      coverPath,
    ]);
    const coverData = new Uint8Array(readFileSync(coverPath));
    size = readFileSync(audioPath).byteLength;
    const contentHash = createHash("sha256").update(readFileSync(audioPath)).digest("hex");
    etag = `"${contentHash}-original"`;

    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
            ('00000000-0000-7000-8000-000000000001', 'QB9', 'QB9', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
          yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at) VALUES
            ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', 2023, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
          yield* sql`INSERT INTO tracks (id, title, album_id, track_no, disc_no, duration_ms, path, format, content_hash, added_at, updated_at, size_bytes) VALUES
            ('00000000-0000-7000-8000-000000000100', 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 1, 1, 1000, ${audioPath}, 'flac', ${contentHash}, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', ${size})`;
          yield* storeCover({
            albumId: "00000000-0000-7000-8000-000000000010",
            mime: "image/jpeg",
            data: coverData,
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

    trackId = "00000000-0000-7000-8000-000000000100";
    const web = createWebHandler({ filename, secret: "test-secret" });
    dispose = web.dispose;
    const setup = await web.handler(
      new Request("http://localhost/api/v1/auth/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "owner", password: "correct horse" }),
      }),
    );
    cookie = sessionCookie(setup);
  });

  afterEach(async () => {
    await dispose();
    await rm(base, { recursive: true, force: true });
  });

  test("streams the original with range support", async () => {
    const web = createWebHandler({ filename, secret: "test-secret" });
    const full = await web.handler(request("GET", `/api/v1/stream/${trackId}`, cookie));
    expect(full.status).toBe(200);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("etag")).toBe(etag);
    expect((await full.arrayBuffer()).byteLength).toBe(size);

    const partial = await web.handler(
      request("GET", `/api/v1/stream/${trackId}`, cookie, "bytes=0-99"),
    );
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe(`bytes 0-99/${size}`);
    expect((await partial.arrayBuffer()).byteLength).toBe(100);

    const invalid = await web.handler(
      request("GET", `/api/v1/stream/${trackId}`, cookie, `bytes=${size + 10}-`),
    );
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get("content-range")).toBe(`bytes */${size}`);

    const notModified = await web.handler(
      new Request(`http://localhost/api/v1/stream/${trackId}`, {
        headers: { cookie, "if-none-match": etag },
      }),
    );
    expect(notModified.status).toBe(304);

    const head = await web.handler(request("HEAD", `/api/v1/stream/${trackId}`, cookie));
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe(String(size));
    expect((await head.arrayBuffer()).byteLength).toBe(0);
    await web.dispose();
  });

  test("transcodes to AAC and caches the result", async () => {
    const web = createWebHandler({ filename, secret: "test-secret" });
    const response = await web.handler(
      request("GET", `/api/v1/stream/${trackId}?format=aac&maxBitrate=128`, cookie),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("audio/mp4");
    expect(response.headers.get("etag")).not.toBe(etag);
    const bytes = await response.arrayBuffer();
    expect(bytes.byteLength).toBeGreaterThan(0);

    const cached = await web.handler(
      request("GET", `/api/v1/stream/${trackId}?format=aac&maxBitrate=128`, cookie),
    );
    expect(cached.status).toBe(200);
    await web.dispose();
  });

  test("downloads with attachment disposition", async () => {
    const web = createWebHandler({ filename, secret: "test-secret" });
    const response = await web.handler(request("GET", `/api/v1/download/${trackId}`, cookie));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("attachment");
    await web.dispose();
  });

  test("serves the extracted album cover", async () => {
    const web = createWebHandler({ filename, secret: "test-secret" });
    const albums = await web.handler(request("GET", "/api/v1/albums", cookie));
    const albumBody = (await albums.json()) as { items: ReadonlyArray<{ coverId: string | null }> };
    const coverId = albumBody.items[0]?.coverId;
    expect(coverId).toEqual(expect.any(String));

    const cover = await web.handler(request("GET", `/api/v1/cover/album/${coverId}`, cookie));
    expect(cover.status).toBe(200);
    expect(cover.headers.get("content-type")).toContain("image/jpeg");
    expect((await cover.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const metadata = await web.handler(
      new Request(`http://localhost/api/v1/cover/album/${coverId}`, {
        headers: { cookie, accept: "application/json" },
      }),
    );
    expect(metadata.status).toBe(200);
    const body = (await metadata.json()) as { width: number; height: number };
    expect(body.width).toBe(64);
    expect(body.height).toBe(64);
    await web.dispose();
  });
});
