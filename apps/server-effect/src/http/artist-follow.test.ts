import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { deriveCsrfToken, hashToken } from "../auth/tokens.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { asRecord, asStrictRecordArray, readJsonObject } from "./test-helpers.ts";

const secret = "artist-follow-test";
const added = "2026-09-01T00:00:00Z";
const DAY_MS = 86_400_000;
const id = (number: number) => `00000000-0000-7000-8000-${String(number).padStart(12, "0")}`;
const token = (account: string) => `artist-follow-fixture-${account}`;
const day = (offset: number) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);

const known = id(1);
const fresh = id(2);
const ghost = id(3);
const accented = id(4);
const twin = id(5);
const homonym = id(6);
const knownAlias = id(7);
const ownedAlbum = id(11);

const knownMbid = "11111111-1111-4111-8111-111111111111";
const freshMbid = "22222222-2222-4222-8222-222222222222";
const ghostMbid = "33333333-3333-4333-8333-333333333333";
const otherMbid = "44444444-4444-4444-8444-444444444444";
const twinMbid = "66666666-6666-4666-8666-666666666666";
const twinOtherMbid = "77777777-7777-4777-8777-777777777777";

interface LidarrCall {
  readonly method: string;
  readonly path: string;
  readonly term: string | null;
  readonly body: unknown;
}

const readBody = (request: IncomingMessage) =>
  new Promise<unknown>((resolve) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      resolve(text.length === 0 ? null : JSON.parse(text));
    });
  });

const send = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

const startLidarr = async (options?: { readonly artistPayload: unknown }) => {
  const calls: Array<LidarrCall> = [];
  const artists: Array<{
    readonly id: number;
    readonly artistName: string;
    readonly foreignArtistId: string;
    readonly monitored?: boolean;
  }> = [
    { id: 1, artistName: "Known", foreignArtistId: knownMbid },
    { id: 2, artistName: "Other", foreignArtistId: otherMbid },
    { id: 3, artistName: "Accented Band", foreignArtistId: "55555555-5555-4555-8555-555555555555" },
    { id: 5, artistName: "Twin", foreignArtistId: twinMbid },
    { id: 6, artistName: "twin", foreignArtistId: twinOtherMbid },
  ];
  const album = (input: {
    readonly title: string;
    readonly foreignAlbumId: string;
    readonly artist: { readonly artistName: string; readonly foreignArtistId: string };
    readonly releaseDate: string;
    readonly albumType: string;
  }) => ({
    id: 0,
    title: input.title,
    foreignAlbumId: input.foreignAlbumId,
    albumType: input.albumType,
    releaseDate: `${input.releaseDate}T00:00:00Z`,
    monitored: false,
    artist: input.artist,
  });
  const calendar = () => [
    album({
      title: "Owned Record",
      foreignAlbumId: "album-owned",
      artist: artists[0] ?? { artistName: "", foreignArtistId: "" },
      releaseDate: day(-10),
      albumType: "Album",
    }),
    album({
      title: "Next One",
      foreignAlbumId: "album-next",
      artist: artists[0] ?? { artistName: "", foreignArtistId: "" },
      releaseDate: day(10),
      albumType: "Single",
    }),
    album({
      title: "Not Followed",
      foreignAlbumId: "album-other",
      artist: { artistName: "Other", foreignArtistId: otherMbid },
      releaseDate: day(-1),
      albumType: "Album",
    }),
    album({
      title: "Twin Album",
      foreignAlbumId: "album-twin",
      artist: { artistName: "Twin", foreignArtistId: twinMbid },
      releaseDate: day(-2),
      albumType: "Album",
    }),
    ...(artists.some((artist) => artist.foreignArtistId === freshMbid)
      ? [
          album({
            title: "Fresh Start",
            foreignAlbumId: "album-fresh",
            artist: { artistName: "Fresh", foreignArtistId: freshMbid },
            releaseDate: day(-5),
            albumType: "EP",
          }),
        ]
      : []),
  ];
  const server = createServer((request, response) => {
    const parsed = new URL(request.url ?? "/", "http://localhost");
    void readBody(request).then((body) => {
      const term = parsed.searchParams.get("term");
      calls.push({ method: request.method ?? "GET", path: parsed.pathname, term, body });
      if (parsed.pathname === "/api/v1/artist" && request.method === "GET") {
        send(response, 200, options === undefined ? artists : options.artistPayload);
        return;
      }
      if (parsed.pathname === "/api/v1/artist/lookup") {
        const homonyms = [
          { artistName: "Homonym", foreignArtistId: "88888888-8888-4888-8888-888888888888" },
          { artistName: "Homonym", foreignArtistId: "99999999-9999-4999-8999-999999999999" },
        ];
        const candidates =
          term === `lidarr:${freshMbid}`
            ? [{ artistName: "Fresh", foreignArtistId: freshMbid }]
            : term === "Homonym"
              ? homonyms
              : [];
        send(response, 200, candidates);
        return;
      }
      if (parsed.pathname === "/api/v1/artist" && request.method === "POST") {
        const addOptions = asRecord(asRecord(body)["addOptions"]);
        artists.push({
          id: 4,
          artistName: "Fresh",
          foreignArtistId: freshMbid,
          monitored: asRecord(body)["monitored"] === true && addOptions["monitor"] !== "none",
        });
        send(response, 201, { id: 4 });
        return;
      }
      if (
        parsed.pathname === "/api/v1/qualityprofile" ||
        parsed.pathname === "/api/v1/metadataprofile"
      ) {
        send(response, 200, [{ id: 1, name: "Default" }]);
        return;
      }
      if (parsed.pathname === "/api/v1/calendar") {
        send(response, 200, calendar());
        return;
      }
      send(response, 404, { message: `unhandled ${request.method} ${parsed.pathname}` });
    });
  });
  const port = await new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(address !== null && typeof address === "object" ? address.port : 0);
    });
  });
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    artists,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

const seed = Effect.gen(function* () {
  yield* runMigrations;
  const sql = yield* SqlClient.SqlClient;
  const accounts: ReadonlyArray<readonly [string, string]> = [
    ["owner", "owner"],
    ["member", "member"],
  ];
  for (const [account, role] of accounts) {
    yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
      VALUES (${account}, ${account}, ${account}, 'unused', ${role}, ${added})`;
    yield* sql`INSERT INTO sessions (id, user_id, token_hash, created_at, last_used_at, expires_at)
      VALUES (${account}, ${account}, ${hashToken(token(account))}, ${added}, ${added}, '9999-12-31T00:00:00Z')`;
  }
  const artists: ReadonlyArray<readonly [string, string, string | null]> = [
    [known, "Known", knownMbid],
    [fresh, "Fresh", freshMbid],
    [ghost, "Ghost", ghostMbid],
    [accented, "Àccented Bänd", null],
    [twin, "Twin", null],
    [homonym, "Homonym", null],
    [knownAlias, "KNOWN", null],
  ];
  for (const [artistId, name, mbid] of artists) {
    yield* sql`INSERT INTO artists (id, name, sort_name, mbid, added_at, updated_at)
      VALUES (${artistId}, ${name}, ${name}, ${mbid}, ${added}, ${added})`;
  }
  yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at)
    VALUES (${ownedAlbum}, 'owned record', 'owned record', ${added}, ${added})`;
  yield* sql`INSERT INTO album_artists (album_id, artist_id, position) VALUES (${ownedAlbum}, ${known}, 0)`;
});

interface App {
  readonly call: (input: {
    readonly account: string;
    readonly method: string;
    readonly path: string;
    readonly csrf?: boolean;
  }) => Promise<{ readonly status: number; readonly body: Record<string, unknown> }>;
  readonly dispose: () => Promise<void>;
}

const makeApp = async (input: {
  readonly directory: string;
  readonly lidarrUrl: string | null;
}) => {
  const filename = join(input.directory, `sonar-${Math.random().toString(36).slice(2)}.db`);
  await Effect.runPromise(Effect.provide(seed, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret,
    config:
      input.lidarrUrl === null
        ? { lidarrUrl: "", lidarrApiKey: "", searchProviders: [] }
        : {
            searchProviders: [],
            lidarrUrl: input.lidarrUrl,
            lidarrApiKey: "lidarr-api-key-for-tests",
            lidarrRootFolder: "/data/inbox",
          },
  });
  const app: App = {
    call: async (request) => {
      const headers: Record<string, string> = { cookie: `sonar_session=${token(request.account)}` };
      if (request.csrf !== false)
        headers["x-sonar-csrf"] = deriveCsrfToken(secret, token(request.account));
      const response = await web.handler(
        new Request(`http://sonar.test${request.path}`, { method: request.method, headers }),
      );
      const text = await response.text();
      return {
        status: response.status,
        body: text.length === 0 ? {} : await readJsonObject(new Response(text)),
      };
    },
    dispose: web.dispose,
  };
  return app;
};

const follow = (app: App, account: string, artistId: string) =>
  app.call({ account, method: "PUT", path: `/api/v1/artists/${artistId}/follow` });

describe("artist follows with Lidarr", () => {
  let directory = "";
  let lidarr: Awaited<ReturnType<typeof startLidarr>> | null = null;
  let app: App | null = null;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "sonar-artist-follow-"));
    lidarr = await startLidarr();
    app = await makeApp({ directory, lidarrUrl: lidarr.url });
  });

  afterEach(async () => {
    if (app !== null) await app.dispose();
    if (lidarr !== null) await lidarr.close();
    await rm(directory, { recursive: true, force: true });
  });

  const ready = () => {
    if (app === null || lidarr === null) throw new Error("fixture missing");
    return { app, lidarr };
  };

  test("owner follow adds a missing artist to Lidarr without monitoring or searching albums", async () => {
    const { app, lidarr } = ready();
    const first = await follow(app, "owner", fresh);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ artistId: fresh, lidarr: "tracked" });
    const added = lidarr.calls.filter((call) => call.method === "POST");
    expect(added).toHaveLength(1);
    expect(asRecord(added[0]?.body)).toMatchObject({
      foreignArtistId: freshMbid,
      monitored: true,
      monitorNewItems: "none",
      addOptions: { monitor: "unknown", albumsToMonitor: [], searchForMissingAlbums: false },
    });
    expect(lidarr.artists.find((artist) => artist.foreignArtistId === freshMbid)?.monitored).toBe(
      true,
    );
    const again = await follow(app, "owner", fresh);
    expect(again.body["followedAt"]).toBe(first.body["followedAt"]);
    expect(lidarr.calls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect(lidarr.calls.some((call) => call.path === "/api/v1/command")).toBe(false);
  });

  test("looks a local MBID up as lidarr:<mbid>", async () => {
    const { app, lidarr } = ready();
    await follow(app, "owner", fresh);
    expect(
      lidarr.calls.filter((call) => call.path === "/api/v1/artist/lookup").map((call) => call.term),
    ).toEqual([`lidarr:${freshMbid}`]);
  });

  test("same-name Lidarr artists make a follow ambiguous and their releases skipped", async () => {
    const { app, lidarr } = ready();
    expect((await follow(app, "owner", twin)).body["lidarr"]).toBe("ambiguous");
    expect((await follow(app, "owner", homonym)).body["lidarr"]).toBe("ambiguous");
    expect(lidarr.calls.filter((call) => call.method !== "GET")).toEqual([]);
    const result = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows/releases",
    });
    expect(result.status).toBe(200);
    expect(result.body["items"]).toEqual([]);
    expect(result.body["artists"]).toEqual([
      { artistId: homonym, name: "Homonym", state: "not_found" },
      { artistId: twin, name: "Twin", state: "ambiguous" },
    ]);
  });

  test("lists a Lidarr artist's release for every followed local artist matching it", async () => {
    const { app } = ready();
    await follow(app, "owner", known);
    await follow(app, "owner", knownAlias);
    const result = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows/releases",
    });
    const next = asStrictRecordArray(result.body["items"]).filter(
      (item) => item["providerId"] === "album-next",
    );
    expect(next.map((item) => asRecord(item["artist"])["id"])).toEqual([known, knownAlias]);
  });

  test("reports known, unknown and accent-insensitive artists without changing Lidarr", async () => {
    const { app, lidarr } = ready();
    expect((await follow(app, "owner", known)).body["lidarr"]).toBe("tracked");
    expect((await follow(app, "owner", accented)).body["lidarr"]).toBe("tracked");
    expect((await follow(app, "owner", ghost)).body["lidarr"]).toBe("not_found");
    expect(lidarr.calls.filter((call) => call.method !== "GET")).toEqual([]);
  });

  test("a member follow is stored but never touches Lidarr", async () => {
    const { app, lidarr } = ready();
    const result = await follow(app, "member", fresh);
    expect(result.body["lidarr"]).toBe("owner_required");
    expect(lidarr.calls).toEqual([]);
    const list = await app.call({
      account: "member",
      method: "GET",
      path: "/api/v1/artist-follows",
    });
    expect(
      asStrictRecordArray(list.body["items"]).map((item) => asRecord(item["artist"])["id"]),
    ).toEqual([fresh]);
    const ownerList = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows",
    });
    expect(ownerList.body["total"]).toBe(0);
  });

  test("lists releases of followed artists only, upcoming first, owned ones linked", async () => {
    const { app } = ready();
    await follow(app, "owner", known);
    await follow(app, "owner", fresh);
    await follow(app, "owner", ghost);
    const result = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows/releases",
    });
    expect(result.status).toBe(200);
    expect(result.body["from"]).toBe(day(-90));
    expect(result.body["to"]).toBe(day(90));
    expect(asStrictRecordArray(result.body["items"])).toEqual([
      {
        provider: "lidarr",
        providerId: "album-next",
        title: "Next One",
        releaseType: "single",
        releaseDate: day(10),
        upcoming: true,
        artist: { id: known, name: "Known" },
        owned: false,
        albumId: null,
        requestable: true,
        url: "https://musicbrainz.org/release-group/album-next",
      },
      {
        provider: "lidarr",
        providerId: "album-fresh",
        title: "Fresh Start",
        releaseType: "ep",
        releaseDate: day(-5),
        upcoming: false,
        artist: { id: fresh, name: "Fresh" },
        owned: false,
        albumId: null,
        requestable: true,
        url: "https://musicbrainz.org/release-group/album-fresh",
      },
      {
        provider: "lidarr",
        providerId: "album-owned",
        title: "Owned Record",
        releaseType: "album",
        releaseDate: day(-10),
        upcoming: false,
        artist: { id: known, name: "Known" },
        owned: true,
        albumId: ownedAlbum,
        requestable: false,
        url: "https://musicbrainz.org/release-group/album-owned",
      },
    ]);
    expect(result.body["artists"]).toEqual([
      { artistId: fresh, name: "Fresh", state: "tracked" },
      { artistId: ghost, name: "Ghost", state: "not_found" },
      { artistId: known, name: "Known", state: "tracked" },
    ]);
  });

  test("unfollowing removes the artist's releases and keeps the window bounded", async () => {
    const { app } = ready();
    await follow(app, "owner", known);
    const removed = await app.call({
      account: "owner",
      method: "DELETE",
      path: `/api/v1/artists/${known}/follow`,
    });
    expect(removed.status).toBe(204);
    const result = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows/releases?pastDays=7&futureDays=0",
    });
    expect(result.body["items"]).toEqual([]);
    expect(result.body["artists"]).toEqual([]);
    const invalid = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows/releases?pastDays=400",
    });
    expect(invalid.status).toBe(422);
    expect(invalid.body["code"]).toBe("invalid_limit");
    for (const query of ["pastDays=1.5", "futureDays=-1", "futureDays=366", "pastDays=abc"]) {
      const rejected = await app.call({
        account: "owner",
        method: "GET",
        path: `/api/v1/artist-follows/releases?${query}`,
      });
      expect(rejected.status, query).toBe(422);
    }
  });

  test("rejects unknown artists and missing CSRF", async () => {
    const { app } = ready();
    const unknown = await follow(app, "owner", id(999));
    expect(unknown.status).toBe(404);
    expect(unknown.body["code"]).toBe("artist_not_found");
    const noCsrf = await app.call({
      account: "owner",
      method: "PUT",
      path: `/api/v1/artists/${known}/follow`,
      csrf: false,
    });
    expect(noCsrf.status).toBe(403);
  });
});

describe("artist follows without a working Lidarr", () => {
  let directory = "";

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "sonar-artist-follow-degraded-"));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test("stores the follow and answers provider_unavailable when Lidarr is not configured", async () => {
    const app = await makeApp({ directory, lidarrUrl: null });
    expect((await follow(app, "owner", known)).body["lidarr"]).toBe("not_configured");
    const releases = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows/releases",
    });
    expect(releases.status).toBe(503);
    expect(releases.body["code"]).toBe("provider_unavailable");
    const list = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows",
    });
    expect(list.body["total"]).toBe(1);
    await app.dispose();
  });

  test("reports unavailable when Lidarr answers an undecodable payload", async () => {
    const lidarr = await startLidarr({ artistPayload: { artists: "not a list" } });
    const app = await makeApp({ directory, lidarrUrl: lidarr.url });
    const result = await follow(app, "owner", fresh);
    expect(result.status).toBe(200);
    expect(result.body["lidarr"]).toBe("unavailable");
    expect(lidarr.calls.filter((call) => call.method !== "GET")).toEqual([]);
    await app.dispose();
    await lidarr.close();
  });

  test("keeps the follow when Lidarr is unreachable", async () => {
    const lidarr = await startLidarr();
    const url = lidarr.url;
    await lidarr.close();
    const app = await makeApp({ directory, lidarrUrl: url });
    const result = await follow(app, "owner", fresh);
    expect(result.status).toBe(200);
    expect(result.body["lidarr"]).toBe("unavailable");
    const releases = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows/releases",
    });
    expect(releases.status).toBe(503);
    expect(releases.body["code"]).toBe("provider_unavailable");
    const list = await app.call({
      account: "owner",
      method: "GET",
      path: "/api/v1/artist-follows",
    });
    expect(list.body["total"]).toBe(1);
    await app.dispose();
  });
});
