import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { asRecord, asRecordArray, readJsonObject, sessionCookie } from "./test-helpers.ts";

const base = join(tmpdir(), `sonar-video-${randomUUID()}`);
const videoId = "00000000-0000-7000-8000-000000000200";
const bytes = new TextEncoder().encode("0123456789abcdef");

const request = (input: {
  readonly method: string;
  readonly path: string;
  readonly cookie?: string | undefined;
  readonly range?: string | undefined;
}): Request => {
  const headers: Record<string, string> = {};
  if (input.cookie !== undefined) headers["cookie"] = input.cookie;
  if (input.range !== undefined) headers["range"] = input.range;
  return new Request(`http://localhost${input.path}`, { method: input.method, headers });
};

describe("video API", () => {
  let filename = "";
  let videoPath = "";
  let cookie = "";
  let dispose: () => Promise<void>;

  beforeEach(async () => {
    await rm(base, { recursive: true, force: true });
    await mkdir(base, { recursive: true });
    filename = join(base, "sonar.db");
    videoPath = join(base, "Clip.mp4");
    await writeFile(videoPath, bytes);

    await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          yield* runMigrations;
          const sql = yield* SqlClient.SqlClient;
          yield* sql`INSERT INTO videos (
            id, title, duration_ms, width, height, path, format, content_hash, size_bytes,
            missing, added_at, updated_at
          ) VALUES (
            ${videoId}, 'Clip test', 2000, 640, 360, ${videoPath}, 'mp4', 'hash-video', ${bytes.byteLength},
            0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
          )`;
          yield* sql`INSERT INTO videos (
            id, title, duration_ms, width, height, path, format, size_bytes, missing, added_at, updated_at
          ) VALUES (
            '00000000-0000-7000-8000-000000000201', 'Disparu', 1000, 320, 180,
            ${join(base, "Missing.webm")}, 'webm', 10, 1, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
          )`;
        }),
        databaseLayer({ filename }),
      ),
    );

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

  test("lists visible clips and streams ranges with the video content type", async () => {
    const web = createWebHandler({ filename, secret: "test-secret" });
    try {
      const unauthorized = await web.handler(request({ method: "GET", path: "/api/v1/videos" }));
      expect(unauthorized.status).toBe(401);

      const listed = await web.handler(request({ method: "GET", path: "/api/v1/videos", cookie }));
      expect(listed.status).toBe(200);
      const body = await readJsonObject(listed);
      expect(body["total"]).toBe(1);
      const first = asRecord(asRecordArray(body["items"])[0]);
      expect(first["title"]).toBe("Clip test");
      expect(first["format"]).toBe("mp4");
      expect(first["width"]).toBe(640);

      const full = await web.handler(
        request({ method: "GET", path: `/api/v1/videos/${videoId}/stream`, cookie }),
      );
      expect(full.status).toBe(200);
      expect(full.headers.get("accept-ranges")).toBe("bytes");
      expect(full.headers.get("content-type")).toBe("video/mp4");
      expect((await full.arrayBuffer()).byteLength).toBe(bytes.byteLength);

      const partial = await web.handler(
        request({
          method: "GET",
          path: `/api/v1/videos/${videoId}/stream`,
          cookie,
          range: "bytes=0-3",
        }),
      );
      expect(partial.status).toBe(206);
      expect(partial.headers.get("content-range")).toBe(`bytes 0-3/${bytes.byteLength}`);
      expect(await partial.text()).toBe("0123");

      const head = await web.handler(
        request({ method: "HEAD", path: `/api/v1/videos/${videoId}/stream`, cookie }),
      );
      expect(head.status).toBe(200);
      expect(head.headers.get("content-length")).toBe(String(bytes.byteLength));

      const missing = await web.handler(
        request({
          method: "GET",
          path: "/api/v1/videos/00000000-0000-7000-8000-000000000299/stream",
          cookie,
        }),
      );
      expect(missing.status).toBe(404);
    } finally {
      await web.dispose();
    }
  });
});
