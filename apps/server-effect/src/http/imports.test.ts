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

const base = join(tmpdir(), `sonar-import-${randomUUID()}`);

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
  options: { cookie?: string; csrf?: string; body?: unknown } = {},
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
    yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, isrc, added_at, updated_at)
      VALUES
      ('00000000-0000-7000-8000-000000000100', 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 1000, '/tmp/i1.flac', 'flac', 'FR1234567890', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000101', 'Soleil', '00000000-0000-7000-8000-000000000010', 2000, '/tmp/i2.flac', 'flac', NULL, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      ('00000000-0000-7000-8000-000000000100', '00000000-0000-7000-8000-000000000001', 0, 'primary'),
      ('00000000-0000-7000-8000-000000000101', '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
  });

const createApp = async (): Promise<TestApp> => {
  const filename = join(base, "sonar.db");
  await mkdir(join(base, "imports"), { recursive: true });
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  await Effect.runPromise(Effect.provide(seed(), databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: { importDir: join(base, "imports") },
  });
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

const waitForImport = async (app: TestApp, importId: string): Promise<Record<string, unknown>> => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await app.handle(
      request("GET", `/api/v1/imports/${importId}`, { cookie: app.cookie }),
    );
    const body = await readJson(response);
    if (body["status"] === "succeeded" || body["status"] === "failed") return body;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("import did not finish");
};

describe("YouTube Music import", () => {
  let app: TestApp;

  beforeEach(async () => {
    await rm(base, { recursive: true, force: true });
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        await rm(base, { recursive: true, force: true });
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  });

  const mutate = () => ({ cookie: app.cookie, csrf: app.csrf });

  const writeExport = async (): Promise<string> => {
    const path = join(base, "imports", "ytmusic-export.json");
    await writeFile(
      path,
      JSON.stringify({
        playlists: [
          {
            name: "Rap FR soirée",
            tracks: [
              { title: "Nuit Blanche", artist: "QB9", isrc: "FR1234567890" },
              { title: "Soleil", artist: "QB9" },
              { title: "Inconnu", artist: "Personne" },
            ],
          },
        ],
      }),
    );
    return path;
  };

  test("imports playlists, resolves tracks and reports unresolved entries", async () => {
    const path = await writeExport();
    const started = await app.handle(
      request("POST", "/api/v1/imports/ytmusic", {
        ...mutate(),
        body: { takeoutPath: path },
      }),
    );
    expect(started.status).toBe(202);
    const startedBody = await readJson(started);

    const finished = await waitForImport(app, String(startedBody["importId"]));
    expect(finished["status"]).toBe("succeeded");
    expect(finished["stats"]).toMatchObject({ playlists: 1, tracks: 3, resolved: 2, skipped: 1 });
    const unresolved = finished["unresolved"] as ReadonlyArray<Record<string, unknown>>;
    expect(unresolved).toHaveLength(1);
    expect(unresolved[0]).toMatchObject({ title: "Inconnu", reason: "not_found" });

    const playlists = await app.handle(request("GET", "/api/v1/playlists", { cookie: app.cookie }));
    const playlistBody = await readJson(playlists);
    expect(playlistBody["total"]).toBe(1);
    const playlist = (playlistBody["items"] as ReadonlyArray<Record<string, unknown>>)[0];
    expect(playlist?.["name"]).toBe("Rap FR soirée");
    expect(playlist?.["itemCount"]).toBe(2);

    const tags = await app.handle(
      request("GET", "/api/v1/tracks/00000000-0000-7000-8000-000000000100/tags", {
        cookie: app.cookie,
      }),
    );
    const tagItems = (await readJson(tags))["items"] as ReadonlyArray<Record<string, unknown>>;
    const legacy = tagItems.find(
      (item) => (item["tag"] as Record<string, unknown>)["slug"] === "legacy-ytmusic",
    );
    expect(legacy).toBeDefined();
    expect(legacy?.["source"]).toBe("import");
  });

  test("rejects missing sources and ambiguous request shapes", async () => {
    const missing = await app.handle(
      request("POST", "/api/v1/imports/ytmusic", {
        ...mutate(),
        body: { takeoutPath: join(base, "imports", "nope.json") },
      }),
    );
    expect(missing.status).toBe(422);
    expect(await readJson(missing)).toMatchObject({ code: "import_source_missing" });

    const outside = await app.handle(
      request("POST", "/api/v1/imports/ytmusic", {
        ...mutate(),
        body: { takeoutPath: join(base, "ytmusic-export.json") },
      }),
    );
    expect(outside.status).toBe(422);
    expect(await readJson(outside)).toMatchObject({ code: "import_path_forbidden" });

    const both = await app.handle(
      request("POST", "/api/v1/imports/ytmusic", {
        ...mutate(),
        body: { headers: { cookie: "x" }, takeoutPath: "/tmp/x.json" },
      }),
    );
    expect(both.status).toBe(400);

    const headersOnly = await app.handle(
      request("POST", "/api/v1/imports/ytmusic", {
        ...mutate(),
        body: { headers: { cookie: "x" } },
      }),
    );
    expect(headersOnly.status).toBe(422);
  });

  test("lists imports", async () => {
    const path = await writeExport();
    const started = await app.handle(
      request("POST", "/api/v1/imports/ytmusic", { ...mutate(), body: { takeoutPath: path } }),
    );
    await waitForImport(app, String((await readJson(started))["importId"]));
    const listed = await app.handle(request("GET", "/api/v1/imports", { cookie: app.cookie }));
    expect((await readJson(listed))["total"]).toBe(1);
  });
});
