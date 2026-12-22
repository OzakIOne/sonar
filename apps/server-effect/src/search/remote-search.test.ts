import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "../http/app.ts";
import {
  asRecord,
  asStrictRecordArray,
  jsonRequest as request,
  readJsonObject,
  sessionCookie,
} from "../http/test-helpers.ts";
import { emptyPluginHost, type PluginHostShape } from "../plugins/host.ts";

const at = "2026-01-01T00:00:00Z";
const id = (suffix: string): string => `00000000-0000-7000-8000-${suffix.padStart(12, "0")}`;
const releaseGroupId = "6a4f4a30-3c0d-3a6e-9a39-6a3b4c1f6d10";

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
    (${id("1")}, 'Daft Punk', 'Daft Punk', ${at}, ${at}),
    (${id("2")}, 'Beyoncé', 'Beyonce', ${at}, ${at})`;
  yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
    (${id("10")}, 'Discovery', 'Discovery', ${at}, ${at})`;
  yield* sql`INSERT INTO album_artists (album_id, artist_id, position) VALUES (${id("10")}, ${id("1")}, 0)`;
  yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, isrc, added_at, updated_at) VALUES
    (${id("100")}, 'One More Time', ${id("10")}, 1, 1000, '/lib/a.flac', 'flac', NULL, ${at}, ${at}),
    (${id("101")}, 'Aerodynamic', ${id("10")}, 2, 1000, '/lib/b.flac', 'flac', 'GBDUW0000059', ${at}, ${at})`;
  yield* sql`INSERT INTO track_artists (track_id, artist_id, position) VALUES
    (${id("100")}, ${id("1")}, 0),
    (${id("101")}, ${id("1")}, 0)`;
});

interface FakeService {
  readonly url: string;
  readonly calls: Array<{ readonly path: string; readonly userAgent: string | undefined }>;
  readonly close: () => Promise<void>;
}

const startFake = async (
  respond: (path: string) => { readonly status: number; readonly body: string },
): Promise<FakeService> => {
  const calls: Array<{ readonly path: string; readonly userAgent: string | undefined }> = [];
  const server: Server = createServer((incoming, outgoing) => {
    const parsed = new URL(incoming.url ?? "/", "http://fake");
    calls.push({
      path: `${parsed.pathname}${parsed.search}`,
      userAgent: incoming.headers["user-agent"],
    });
    const reply = respond(parsed.pathname);
    outgoing.writeHead(reply.status, { "content-type": "application/json" });
    outgoing.end(reply.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

const deezerPayloads: Readonly<Record<string, unknown>> = {
  "/search/track": {
    data: [
      {
        id: 3135556,
        title: "One More Time",
        link: "https://www.deezer.com/track/3135556",
        duration: 320,
        artist: { name: "Daft Punk" },
        album: { title: "Discovery", cover_medium: "https://cdn.example/cover.jpg" },
      },
      {
        id: 999,
        title: "Something Else",
        link: "https://www.deezer.com/track/999",
        artist: { name: "Somebody" },
      },
    ],
  },
  "/search/album": {
    data: [
      {
        id: 302127,
        title: "Discovery",
        link: "https://www.deezer.com/album/302127",
        cover_medium: "https://cdn.example/discovery.jpg",
        nb_tracks: 14,
        record_type: "album",
        artist: { name: "Daft Punk" },
      },
    ],
  },
  "/search/artist": {
    data: [
      {
        id: 27,
        name: "Daft Punk",
        link: "https://www.deezer.com/artist/27",
        picture_medium: "https://cdn.example/dp.jpg",
      },
    ],
  },
};

const musicbrainzPayloads: Readonly<Record<string, unknown>> = {
  "/ws/2/recording": {
    recordings: [
      {
        id: "rec-1",
        title: "Aerodynamik",
        length: 212000,
        "artist-credit": [{ name: "Daft Punk", artist: { name: "Daft Punk" } }],
        isrcs: ["GBDUW0000059"],
        releases: [{ title: "Discovery", "release-group": { id: releaseGroupId } }],
      },
    ],
  },
  "/ws/2/release-group": {
    "release-groups": [
      {
        id: releaseGroupId,
        title: "Homework",
        "primary-type": "Album",
        "first-release-date": "1997-01-20",
        "artist-credit": [{ artist: { name: "Daft Punk" } }],
      },
    ],
  },
  "/ws/2/artist": {
    artists: [{ id: "artist-1", name: "Beyonce", disambiguation: "US singer" }],
  },
};

const streamripHost = (): PluginHostShape => ({
  ...emptyPluginHost(),
  list: () => [
    {
      id: "streamrip",
      name: "streamrip",
      version: "1.0.0",
      description: "Downloads from streaming services",
      enabled: true,
      actions: [{ name: "download", description: "Download a link" }],
    },
  ],
});

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
}

const createApp = async (input: {
  readonly config: Partial<ServerConfigShape>;
  readonly plugins?: PluginHostShape;
}): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-remote-search-${randomUUID()}.db`);
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  await Effect.runPromise(Effect.provide(seed, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: { musicbrainzIntervalMs: 0, ...input.config },
    ...(input.plugins === undefined ? {} : { plugins: input.plugins }),
  });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  return { handle: web.handler, dispose: web.dispose, filename, cookie: sessionCookie(setup) };
};

describe("remote search", () => {
  let deezer: FakeService;
  let musicbrainz: FakeService;
  let deezerBody: (path: string) => { readonly status: number; readonly body: string };
  let musicbrainzBody: (path: string) => { readonly status: number; readonly body: string };
  const apps: Array<TestApp> = [];

  beforeEach(async () => {
    deezerBody = (path) => ({ status: 200, body: JSON.stringify(deezerPayloads[path] ?? {}) });
    deezer = await startFake((path) => deezerBody(path));
    musicbrainzBody = (path) => ({
      status: 200,
      body: JSON.stringify(musicbrainzPayloads[path] ?? {}),
    });
    musicbrainz = await startFake((path) => musicbrainzBody(path));
  });

  afterEach(async () => {
    for (const app of apps.splice(0)) {
      await app.dispose();
      for (const suffix of ["", "-wal", "-shm"]) {
        await rm(`${app.filename}${suffix}`, { force: true });
      }
    }
    await deezer.close();
    await musicbrainz.close();
  });

  const open = async (input: {
    readonly config?: Partial<ServerConfigShape>;
    readonly plugins?: PluginHostShape;
  }): Promise<TestApp> => {
    const app = await createApp({
      config: {
        deezerApiUrl: deezer.url,
        musicbrainzApiUrl: `${musicbrainz.url}/ws/2`,
        musicbrainzContact: "admin@sonar.test",
        ...input.config,
      },
      ...(input.plugins === undefined ? {} : { plugins: input.plugins }),
    });
    apps.push(app);
    return app;
  };

  const get = (app: TestApp, query: string) =>
    app.handle(request("GET", `/api/v1/search/remote?${query}`, { cookie: app.cookie }));

  test("maps Deezer results, marks owned items and offers streamrip acquisition", async () => {
    const app = await open({ plugins: streamripHost() });
    const response = await get(app, "q=daft%20punk&provider=deezer&limit=5");
    expect(response.status).toBe(200);
    const body = await readJsonObject(response);
    expect(body["provider"]).toBe("deezer");
    expect(body["query"]).toBe("daft punk");
    const tracks = asStrictRecordArray(body["tracks"]);
    expect(tracks[0]).toEqual({
      provider: "deezer",
      providerId: "3135556",
      title: "One More Time",
      artists: ["Daft Punk"],
      album: "Discovery",
      durationMs: 320000,
      isrc: null,
      url: "https://www.deezer.com/track/3135556",
      coverUrl: "https://cdn.example/cover.jpg",
      ownedId: id("100"),
      acquisition: { via: "streamrip", reference: "https://www.deezer.com/track/3135556" },
    });
    expect(tracks[1]?.["ownedId"]).toBeNull();
    const album = asRecord(asStrictRecordArray(body["albums"])[0]);
    expect(album["ownedId"]).toBe(id("10"));
    expect(album["trackCount"]).toBe(14);
    expect(album["acquisition"]).toEqual({
      via: "streamrip",
      reference: "https://www.deezer.com/album/302127",
    });
    const artist = asRecord(asStrictRecordArray(body["artists"])[0]);
    expect(artist["ownedId"]).toBe(id("1"));
    expect(artist["imageUrl"]).toBe("https://cdn.example/dp.jpg");
    expect(deezer.calls.map((call) => call.path).sort()).toEqual([
      "/search/album?q=daft+punk&limit=5",
      "/search/artist?q=daft+punk&limit=5",
      "/search/track?q=daft+punk&limit=5",
    ]);
  });

  test("offers no acquisition when streamrip is not loaded", async () => {
    const app = await open({});
    const body = await readJsonObject(await get(app, "q=daft&provider=deezer&types=track"));
    expect(asStrictRecordArray(body["tracks"])[0]?.["acquisition"]).toBeNull();
    expect(body["albums"]).toEqual([]);
    expect(deezer.calls.map((call) => call.path)).toEqual(["/search/track?q=daft&limit=10"]);
  });

  test("maps MusicBrainz results, matches ISRC and routes albums to Lidarr", async () => {
    const app = await open({
      config: { lidarrUrl: "http://lidarr.invalid", lidarrApiKey: "lidarr-key-for-tests" },
    });
    const body = await readJsonObject(await get(app, "q=daft%3A%20punk&provider=musicbrainz"));
    const track = asRecord(asStrictRecordArray(body["tracks"])[0]);
    expect(track["isrc"]).toBe("GBDUW0000059");
    expect(track["ownedId"]).toBe(id("101"));
    expect(track["acquisition"]).toBeNull();
    expect(track["url"]).toBe(`${musicbrainz.url}/recording/rec-1`);
    expect(track["coverUrl"]).toBe(
      `https://coverartarchive.org/release-group/${releaseGroupId}/front-250`,
    );
    const album = asRecord(asStrictRecordArray(body["albums"])[0]);
    expect(album["year"]).toBe(1997);
    expect(album["releaseType"]).toBe("album");
    expect(album["ownedId"]).toBeNull();
    expect(album["acquisition"]).toEqual({ via: "lidarr", reference: releaseGroupId });
    const artist = asRecord(asStrictRecordArray(body["artists"])[0]);
    expect(artist["ownedId"]).toBe(id("2"));
    expect(artist["disambiguation"]).toBe("US singer");
    expect(musicbrainz.calls).toHaveLength(3);
    for (const call of musicbrainz.calls) {
      expect(call.userAgent).toBe("Sonar/1.0.0 ( admin@sonar.test )");
      expect(call.path).toContain("query=daft%5C%3A+punk");
      expect(call.path).toContain("fmt=json");
    }
  });

  test("still routes MusicBrainz albums to Lidarr when Lidarr is not configured", async () => {
    const app = await open({});
    const body = await readJsonObject(
      await get(app, "q=homework&provider=musicbrainz&types=album"),
    );
    expect(asStrictRecordArray(body["albums"])[0]?.["acquisition"]).toEqual({
      via: "lidarr",
      reference: releaseGroupId,
    });
  });

  test("spaces MusicBrainz calls by the configured interval", async () => {
    const app = await open({ config: { musicbrainzIntervalMs: 150 } });
    const started = Date.now();
    const response = await get(app, "q=homework&provider=musicbrainz");
    expect(response.status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(300);
  });

  test("retries a MusicBrainz request it was throttled on", async () => {
    const app = await open({});
    const answer = musicbrainzBody;
    const throttled = new Set<string>();
    musicbrainzBody = (path) => {
      if (throttled.has(path)) return answer(path);
      throttled.add(path);
      return { status: 503, body: "{}" };
    };
    const response = await get(app, "q=homework&provider=musicbrainz&types=album");
    expect(response.status).toBe(200);
    expect(musicbrainz.calls).toHaveLength(2);
  });

  test("gives up on MusicBrainz after repeated throttling", async () => {
    const app = await open({});
    musicbrainzBody = () => ({ status: 503, body: "{}" });
    const response = await get(app, "q=homework&provider=musicbrainz&types=album");
    expect(response.status).toBe(503);
    expect(musicbrainz.calls).toHaveLength(3);
  });

  test("serves a repeated search from the cache", async () => {
    const app = await open({});
    await get(app, "q=Daft&provider=deezer&types=artist");
    const again = await get(app, "q=daft&provider=deezer&types=artist");
    expect(again.status).toBe(200);
    expect(deezer.calls).toHaveLength(1);
    await get(app, "q=daft&provider=deezer&types=artist&limit=3");
    expect(deezer.calls).toHaveLength(2);
    await get(app, "q=%21%21%21&provider=deezer&types=artist");
    await get(app, "q=%3F%3F%3F&provider=deezer&types=artist");
    expect(deezer.calls).toHaveLength(4);
  });

  test("answers 503 provider_disabled for a provider left out of the configuration", async () => {
    const app = await open({ config: { searchProviders: ["musicbrainz"] } });
    const response = await get(app, "q=daft&provider=deezer");
    expect(response.status).toBe(503);
    expect((await readJsonObject(response))["code"]).toBe("provider_disabled");
    expect(deezer.calls).toHaveLength(0);
  });

  test("answers 503 provider_unavailable on an HTTP error or an undecodable reply", async () => {
    const app = await open({});
    deezerBody = () => ({ status: 500, body: "{}" });
    const failed = await get(app, "q=daft&provider=deezer&types=track");
    expect(failed.status).toBe(503);
    expect((await readJsonObject(failed))["code"]).toBe("provider_unavailable");
    deezerBody = () => ({ status: 200, body: JSON.stringify({ data: [{ id: "nope" }] }) });
    const garbled = await get(app, "q=punk&provider=deezer&types=track");
    expect(garbled.status).toBe(503);
    expect((await readJsonObject(garbled))["code"]).toBe("provider_unavailable");
  });

  test("answers 503 provider_unavailable when the service is unreachable", async () => {
    const app = await open({ config: { deezerApiUrl: "http://127.0.0.1:1" } });
    const response = await get(app, "q=daft&provider=deezer");
    expect(response.status).toBe(503);
    expect((await readJsonObject(response))["code"]).toBe("provider_unavailable");
  });

  test("rejects invalid parameters and anonymous callers", async () => {
    const app = await open({});
    const cases: ReadonlyArray<readonly [string, number, string]> = [
      ["provider=deezer", 422, "invalid_body"],
      ["q=%20&provider=deezer", 422, "invalid_body"],
      ["q=daft&provider=spotify", 422, "invalid_body"],
      ["q=daft", 422, "invalid_body"],
      ["q=daft&provider=deezer&types=tag", 422, "invalid_body"],
      ["q=daft&provider=deezer&limit=51", 422, "invalid_limit"],
      ["q=daft&provider=deezer&limit=0", 422, "invalid_limit"],
    ];
    for (const [query, status, code] of cases) {
      const response = await get(app, query);
      expect(response.status, query).toBe(status);
      expect((await readJsonObject(response))["code"], query).toBe(code);
    }
    const anonymous = await app.handle(
      request("GET", "/api/v1/search/remote?q=daft&provider=deezer"),
    );
    expect(anonymous.status).toBe(401);
    expect(deezer.calls).toHaveLength(0);
  });
});
