import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { parseLrc } from "../library/lyrics.ts";
import { createWebHandler } from "./app.ts";

const TRACK_WITH_LRC = "00000000-0000-7000-8000-000000000201";
const TRACK_WITHOUT_LRC = "00000000-0000-7000-8000-000000000202";

const req = (
  method: string,
  path: string,
  options: { cookie?: string; body?: unknown } = {},
): Request => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://sonar.test${path}`, init);
};

describe("lyrics parser & HTTP API", () => {
  let dir = "";
  let filename = "";
  let cookie = "";
  let handle: (request: Request) => Promise<Response>;
  let dispose: () => Promise<void>;
  const previousOffline = process.env["SONAR_LYRICS_OFFLINE"];

  beforeEach(async () => {
    process.env["SONAR_LYRICS_OFFLINE"] = "1";
    dir = await mkdtemp(join(tmpdir(), "sonar-lyrics-"));
    filename = join(dir, `db-${randomUUID()}.db`);
    const audioPath = join(dir, "01 Nuit Blanche.flac");
    const lrcPath = join(dir, "01 Nuit Blanche.lrc");
    await writeFile(audioPath, "stub");
    await writeFile(
      lrcPath,
      [
        "[ti:Nuit Blanche]",
        "[ar:QB9]",
        "[00:05.50]Première ligne",
        "[00:12.00][00:40.25]Refrain",
      ].join("\n"),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        const now = "2026-01-01T00:00:00.000Z";
        yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
          VALUES ('00000000-0000-7000-8000-000000000001', 'QB9', 'qb9', ${now}, ${now})`;
        yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at)
          VALUES ('00000000-0000-7000-8000-000000000011', 'Nuit Blanche', 'nuit blanche', 2024, ${now}, ${now})`;
        yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, size_bytes, added_at, updated_at) VALUES
          (${TRACK_WITH_LRC}, 'Nuit Blanche', '00000000-0000-7000-8000-000000000011', 180000, ${audioPath}, 'flac', 1000, ${now}, ${now}),
          (${TRACK_WITHOUT_LRC}, 'Instrumental', '00000000-0000-7000-8000-000000000011', 120000, ${join(dir, "02 Inst.flac")}, 'flac', 1000, ${now}, ${now})`;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );

    const built = createWebHandler({ filename, secret: "lyrics-secret" });
    handle = built.handler;
    dispose = built.dispose;
    const setup = await handle(
      req("POST", "/api/v1/auth/setup", {
        body: { username: "owner", displayName: "Owner", password: "correct horse" },
      }),
    );
    cookie = (setup.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  });

  afterEach(async () => {
    if (previousOffline === undefined) delete process.env["SONAR_LYRICS_OFFLINE"];
    else process.env["SONAR_LYRICS_OFFLINE"] = previousOffline;
    await dispose();
    await rm(dir, { recursive: true, force: true });
  });

  test("parses multi-timestamp LRC lines sorted chronologically and skips metadata", () => {
    const parsed = parseLrc("[ar:QB9]\n[00:15.00]Second\n[00:02.50][00:30.125]Repeated\n");
    expect(parsed).toEqual([
      { timeMs: 2500, text: "Repeated" },
      { timeMs: 15000, text: "Second" },
      { timeMs: 30125, text: "Repeated" },
    ]);
  });

  test("serves local .lrc sidecar lyrics, degrades to none offline, and enforces auth/404", async () => {
    expect((await handle(req("GET", `/api/v1/tracks/${TRACK_WITH_LRC}/lyrics`))).status).toBe(401);
    expect(
      (
        await handle(
          req("GET", "/api/v1/tracks/00000000-0000-7000-8000-000000000999/lyrics", { cookie }),
        )
      ).status,
    ).toBe(404);

    const localResp = await handle(
      req("GET", `/api/v1/tracks/${TRACK_WITH_LRC}/lyrics`, { cookie }),
    );
    expect(localResp.status).toBe(200);
    expect(await localResp.json()).toEqual({
      trackId: TRACK_WITH_LRC,
      source: "local",
      synced: true,
      lines: [
        { timeMs: 5500, text: "Première ligne" },
        { timeMs: 12000, text: "Refrain" },
        { timeMs: 40250, text: "Refrain" },
      ],
      plain: "Première ligne\nRefrain\nRefrain",
      attribution: "Fichier .lrc local",
    });

    const missingResp = await handle(
      req("GET", `/api/v1/tracks/${TRACK_WITHOUT_LRC}/lyrics`, { cookie }),
    );
    expect(missingResp.status).toBe(200);
    expect(await missingResp.json()).toEqual({
      trackId: TRACK_WITHOUT_LRC,
      source: "none",
      synced: false,
      lines: [],
      plain: null,
      attribution: null,
    });
  });
});
