import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createClient, SonarApiError, type SonarClient } from "@sonar/api-client";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";

const TRACK_ID = "00000000-0000-7000-8000-000000000100";

const seed = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000001', 'QB9', 'QB9', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, added_at, updated_at)
      VALUES (${TRACK_ID}, 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 1, 1000,
        '/tmp/client.flac', 'flac', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      (${TRACK_ID}, '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
  });

const makeClient = async (filename: string) => {
  const web = createWebHandler({ filename, secret: "test-secret" });
  let sessionCookie = "";
  const fetchImpl = async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    if (sessionCookie.length > 0) headers.set("cookie", sessionCookie);
    const url = input instanceof Request ? input.url : String(input);
    const response = await web.handler(new Request(url, { ...init, headers }));
    const session = response.headers
      .getSetCookie()
      .find((value) => value.startsWith("sonar_session="));
    if (session !== undefined) sessionCookie = session.split(";")[0] ?? "";
    return response;
  };
  return {
    client: createClient({ baseUrl: "http://sonar", fetch: fetchImpl, credentials: "omit" }),
    dispose: web.dispose,
  };
};

describe("api client against the real handler", () => {
  let filename = "";
  let dispose: () => Promise<void>;
  let client: SonarClient;

  beforeEach(async () => {
    filename = join(tmpdir(), `sonar-client-${randomUUID()}.db`);
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    await Effect.runPromise(Effect.provide(seed(), databaseLayer({ filename })));
    const made = await makeClient(filename);
    dispose = made.dispose;
    client = made.client;
  });

  afterEach(async () => {
    await dispose();
    await rm(filename, { force: true });
    await rm(`${filename}-wal`, { force: true });
    await rm(`${filename}-shm`, { force: true });
  });

  test("walks setup, library, tags and playlists through typed calls", async () => {
    const status = await client.auth.status();
    expect(status.setupRequired).toBe(true);

    const me = await client.auth.setup({ username: "owner", password: "correct horse" });
    expect(me.user.username).toBe("owner");
    expect(client.auth.csrf).toBeDefined();

    const tracks = await client.library.tracks({ limit: 10 });
    expect(tracks.total).toBe(1);
    expect(tracks.items[0]?.title).toBe("Nuit Blanche");

    const tag = await client.tags.create({ facet: "genre", slug: "rap-fr", name: "Rap FR" });
    const assertions = await client.tags.forTrack(TRACK_ID);
    expect(assertions.total).toBeGreaterThanOrEqual(0);
    await client.tags.replaceForTrack(TRACK_ID, [{ tagId: tag.id, value: null }]);
    const effective = await client.tags.forTrack(TRACK_ID);
    expect(effective.items.some((view) => view.tag.slug === "rap-fr")).toBe(true);

    const playlist = await client.playlists.create({
      name: "Client playlist",
      items: [{ trackId: TRACK_ID }],
    });
    expect(playlist.itemCount).toBe(1);
    const resolved = await client.playlists.resolve(playlist.id);
    expect(resolved.itemCount).toBe(1);
    expect(resolved.items[0]?.track.title).toBe("Nuit Blanche");
  });

  test("changes an annotation and lists favorite artists through the typed client", async () => {
    await client.auth.setup({ username: "owner", password: "correct horse" });
    const target = { targetType: "track", targetId: TRACK_ID } as const;
    expect(await client.library.annotation(target)).toEqual({
      ...target,
      favorite: false,
      rating: null,
    });
    const change = { favorite: true, rating: 5 };
    expect(await client.library.annotate({ ...target, change })).toEqual({ ...target, ...change });
    expect((await client.views.run({ query: "rating:5" })).items).toMatchObject([{ id: TRACK_ID }]);
    expect((await client.library.artists({ favorite: true })).total).toBe(0);
  });

  test("sets and clears the favorite through the typed client", async () => {
    await client.auth.setup({ username: "owner", password: "correct horse" });
    const initial = await client.library.track(TRACK_ID);
    expect(initial.favorite).toBe(false);

    await client.library.setFavorite({ trackId: TRACK_ID, favorite: true });
    const result = await client.views.run({ query: "special:favorite" });
    expect(result.items).toMatchObject([{ id: TRACK_ID, favorite: true }]);

    await client.library.setFavorite({ trackId: TRACK_ID, favorite: false });
    expect((await client.library.track(TRACK_ID)).favorite).toBe(false);
  });

  test("surfaces problem codes as typed errors", async () => {
    await client.auth.setup({ username: "owner", password: "correct horse" });
    // @ts-expect-error The contract lists the accepted sorts; this one checks the 422 answer.
    const error = await client.library.tracks({ sort: "bogus" }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SonarApiError);
    if (error instanceof SonarApiError) {
      expect(error.status).toBe(422);
      expect(error.code).toBe("invalid_sort");
    }
  });
});
