import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { deriveCsrfToken, hashToken } from "../auth/tokens.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { asStrictRecordArray, readJsonObject } from "./test-helpers.ts";

const secret = "release-feed-test";
const token = "release-feed-fixture";
const added = "2026-09-01T00:00:00Z";
const id = (number: number) => `00000000-0000-7000-8000-${String(number).padStart(12, "0")}`;
const mbid = (digit: number) => `${digit}`.repeat(8) + "-1111-4111-8111-111111111111";
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const nextYear = String(new Date(Date.now() + 365 * 86_400_000).getUTCFullYear());

const yearAgo = day(-365).slice(0, 4);

const band = id(1);
const twin = id(2);
const unknown = id(3);
const tagged = id(4);
const loner = id(5);
const mistagged = id(6);

const usBand = { id: mbid(1), name: "Guns N’ Roses" };
const otherBand = { id: mbid(2), name: "Guns N' Roses" };
const twinOne = { id: mbid(3), name: "Twin" };
const twinTwo = { id: mbid(4), name: "Twin" };
const taggedArtist = { id: mbid(5), name: "Tagged" };
const lonerArtist = { id: mbid(6), name: "Loner" };

interface Group {
  readonly id: string;
  readonly title: string;
  readonly artist: { readonly id: string; readonly name: string };
  readonly type: string;
  readonly date: string;
}

const groups: ReadonlyArray<Group> = [
  { id: "rg-old-1", title: "Appetite", artist: usBand, type: "Album", date: "1987-07-21" },
  { id: "rg-old-2", title: "Illusion", artist: usBand, type: "Album", date: "1991-09-17" },
  { id: "rg-cover", title: "Appetite", artist: otherBand, type: "Album", date: "2001" },
  { id: "rg-next", title: "Next Record", artist: usBand, type: "Album", date: day(20) },
  { id: "rg-year", title: "Someday", artist: usBand, type: "EP", date: nextYear },
  { id: "rg-tagged", title: "Tagged Single", artist: taggedArtist, type: "Single", date: day(-3) },
  { id: "rg-loner", title: "Alone", artist: lonerArtist, type: "Album", date: day(-300) },
  { id: "rg-vague", title: "Vague", artist: lonerArtist, type: "Album", date: yearAgo },
];

const listen = (server: Server) =>
  new Promise<number>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(address !== null && typeof address === "object" ? address.port : 0);
    });
  });

const startMusicbrainz = async () => {
  const queries: Array<string> = [];
  let busy = false;
  const answer = (path: string, query: string) => {
    if (path.endsWith("/artist"))
      return {
        artists: [twinOne, twinTwo, lonerArtist].filter((artist) =>
          query.includes(`"${artist.name}"`),
        ),
      };
    const [, from = "", to = ""] = /firstreleasedate:\[(\S+) TO (\S+)\]/u.exec(query) ?? [];
    const found = query.startsWith("arid:")
      ? groups.filter(
          (group) => query.includes(group.artist.id) && group.date >= from && group.date <= to,
        )
      : groups.filter((group) => query.includes(`"${group.title}"`));
    return {
      count: found.length,
      "release-groups": found.map((group) => ({
        id: group.id,
        title: group.title,
        "primary-type": group.type,
        "first-release-date": group.date,
        "artist-credit": [{ name: group.artist.name, artist: group.artist }],
      })),
    };
  };
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const query = url.searchParams.get("query") ?? "";
    queries.push(query);
    response.writeHead(busy ? 500 : 200, { "content-type": "application/json" });
    response.end(JSON.stringify(busy ? {} : answer(url.pathname, query)));
  });
  const port = await listen(server);
  return {
    url: `http://127.0.0.1:${port}/ws/2`,
    queries,
    setBusy: (value: boolean) => {
      busy = value;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

const seed = Effect.gen(function* () {
  yield* runMigrations;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
    VALUES ('owner', 'owner', 'owner', 'unused', 'owner', ${added})`;
  yield* sql`INSERT INTO sessions (id, user_id, token_hash, created_at, last_used_at, expires_at)
    VALUES ('owner', 'owner', ${hashToken(token)}, ${added}, ${added}, '9999-12-31T00:00:00Z')`;
  const artists: ReadonlyArray<readonly [string, string, string | null]> = [
    [band, "Guns N' Roses", null],
    [twin, "Twin", null],
    [unknown, "Nobody Knows", null],
    [tagged, "Tagged", taggedArtist.id],
    [loner, "Loner", null],
    [mistagged, "Mistagged", "x) OR status:bootleg OR arid:(y"],
  ];
  for (const [artistId, name, artistMbid] of artists)
    yield* sql`INSERT INTO artists (id, name, sort_name, mbid, added_at, updated_at)
      VALUES (${artistId}, ${name}, ${name}, ${artistMbid}, ${added}, ${added})`;
  const albums: ReadonlyArray<readonly [string, string]> = [
    [id(10), "Appetite"],
    [id(11), "Illusion (Deluxe Edition)"],
  ];
  for (const [albumId, title] of albums) {
    yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at)
      VALUES (${albumId}, ${title}, ${title}, ${added}, ${added})`;
    yield* sql`INSERT INTO album_artists (album_id, artist_id, position) VALUES (${albumId}, ${band}, 0)`;
  }
});

let directory = "";
let musicbrainz: Awaited<ReturnType<typeof startMusicbrainz>>;
const opened: Array<() => Promise<void>> = [];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "sonar-release-feed-"));
  musicbrainz = await startMusicbrainz();
});

afterEach(async () => {
  for (const dispose of opened.splice(0)) await dispose();
  await musicbrainz.close();
  await rm(directory, { recursive: true, force: true });
});

const open = async (config?: Partial<ServerConfigShape>) => {
  const filename = join(directory, "sonar.db");
  await Effect.runPromise(Effect.provide(seed, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret,
    backgroundPolling: true,
    config: {
      lidarrUrl: "",
      lidarrApiKey: "",
      searchProviders: ["musicbrainz"],
      musicbrainzApiUrl: musicbrainz.url,
      musicbrainzIntervalMs: 1,
      ...config,
    },
  });
  opened.push(web.dispose);
  const call = async (method: string, path: string) => {
    const response = await web.handler(
      new Request(`http://sonar.test${path}`, {
        method,
        headers: {
          cookie: `sonar_session=${token}`,
          "x-sonar-csrf": deriveCsrfToken(secret, token),
        },
      }),
    );
    const text = await response.text();
    return {
      status: response.status,
      body: text.length === 0 ? {} : await readJsonObject(new Response(text)),
    };
  };
  const feed = (window = "") => call("GET", `/api/v1/artist-follows/releases${window}`);
  const states = async () =>
    Object.fromEntries(
      asStrictRecordArray((await feed()).body["artists"]).map((artist) => [
        artist["artistId"],
        artist["state"],
      ]),
    );
  return {
    feed,
    states,
    follow: (artistId: string) => call("PUT", `/api/v1/artists/${artistId}/follow`),
    unfollow: (artistId: string) => call("DELETE", `/api/v1/artists/${artistId}/follow`),
  };
};

const WAIT = { timeout: 5000 };

test("a follow brings MusicBrainz releases without Lidarr, using owned albums to pick the artist", async () => {
  const app = await open();
  await app.follow(band);
  await vi.waitFor(async () => expect(await app.states()).toEqual({ [band]: "tracked" }), WAIT);
  const items = asStrictRecordArray((await app.feed("?futureDays=365")).body["items"]);
  expect(new Set(items.map((item) => item["providerId"]))).toEqual(new Set(["rg-next", "rg-year"]));
  expect(items.find((item) => item["providerId"] === "rg-year")).toEqual({
    provider: "musicbrainz",
    providerId: "rg-year",
    title: "Someday",
    releaseType: "ep",
    releaseDate: nextYear,
    upcoming: true,
    artist: { id: band, name: "Guns N' Roses" },
    owned: false,
    albumId: null,
    requestable: false,
    url: `${new URL(musicbrainz.url).origin}/release-group/rg-year`,
  });
});

test("homonyms, unknown artists and tagged artists each get their own state", async () => {
  const app = await open();
  for (const artist of [twin, unknown, tagged, loner, mistagged]) await app.follow(artist);
  await vi.waitFor(
    async () =>
      expect(await app.states()).toEqual({
        [twin]: "ambiguous",
        [unknown]: "not_found",
        [tagged]: "tracked",
        [loner]: "tracked",
        [mistagged]: "not_found",
      }),
    WAIT,
  );
  const titles = async (window: string) =>
    asStrictRecordArray((await app.feed(window)).body["items"]).map((item) => item["title"]);
  expect(await titles("")).toEqual(["Tagged Single"]);
  expect(await titles("?pastDays=365")).toEqual(["Tagged Single", "Alone", "Vague"]);
  expect(musicbrainz.queries.some((query) => query.includes("bootleg"))).toBe(false);
  expect(musicbrainz.queries.some((query) => query.includes('"Tagged"'))).toBe(false);
});

test("a MusicBrainz failure keeps the follow pending and the page answering", async () => {
  musicbrainz.setBusy(true);
  const app = await open();
  await app.follow(loner);
  await vi.waitFor(() => expect(musicbrainz.queries.length).toBeGreaterThan(0), WAIT);
  expect(await app.states()).toEqual({ [loner]: "pending" });
  musicbrainz.setBusy(false);
  await app.follow(tagged);
  await vi.waitFor(
    async () => expect(await app.states()).toEqual({ [loner]: "tracked", [tagged]: "tracked" }),
    WAIT,
  );
});

test("an unreachable Lidarr does not hide MusicBrainz releases", async () => {
  const app = await open({ lidarrUrl: "http://127.0.0.1:1", lidarrApiKey: "unused" });
  await app.follow(tagged);
  await vi.waitFor(async () => expect(await app.states()).toEqual({ [tagged]: "tracked" }), WAIT);
  const result = await app.feed();
  expect(result.status).toBe(200);
  expect(asStrictRecordArray(result.body["items"])).toEqual([
    expect.objectContaining({ providerId: "rg-tagged", requestable: true }),
  ]);
});

test("the MusicBrainz identity settles Lidarr homonyms and keeps a date Lidarr does not know", async () => {
  const lidarr = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const artists = [usBand, otherBand].map((artist, index) => ({
      id: index + 1,
      artistName: "Guns N' Roses",
      foreignArtistId: artist.id,
      monitored: false,
    }));
    const albums = [
      {
        foreignAlbumId: "rg-next",
        title: "Next Record",
        albumType: "Album",
        releaseDate: "",
        artist: artists[0],
      },
    ];
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify(path.endsWith("/calendar") ? albums : artists));
  });
  const port = await listen(lidarr);
  opened.push(async () => {
    await new Promise<void>((resolve) => lidarr.close(() => resolve()));
  });
  const app = await open({ lidarrUrl: `http://127.0.0.1:${port}`, lidarrApiKey: "unused" });
  expect((await app.follow(band)).body["lidarr"]).toBe("ambiguous");
  await vi.waitFor(async () => expect(await app.states()).toEqual({ [band]: "tracked" }), WAIT);
  expect((await app.follow(band)).body["lidarr"]).toBe("tracked");
  const items = asStrictRecordArray((await app.feed()).body["items"]);
  expect(items.filter((item) => item["providerId"] === "rg-next")).toEqual([
    expect.objectContaining({ provider: "lidarr", releaseDate: day(20) }),
  ]);
});

test("an artist nobody follows any more is forgotten and identified again later", async () => {
  const app = await open();
  await app.follow(loner);
  await vi.waitFor(async () => expect(await app.states()).toEqual({ [loner]: "tracked" }), WAIT);
  await app.unfollow(loner);
  await app.follow(tagged);
  await vi.waitFor(async () => expect(await app.states()).toEqual({ [tagged]: "tracked" }), WAIT);
  const before = musicbrainz.queries.length;
  await app.follow(loner);
  await vi.waitFor(
    async () => expect(await app.states()).toEqual({ [loner]: "tracked", [tagged]: "tracked" }),
    WAIT,
  );
  expect(musicbrainz.queries.slice(before).some((query) => query.includes('"Loner"'))).toBe(true);
});

test("without MusicBrainz no query leaves the server", async () => {
  const app = await open({ searchProviders: ["deezer"] });
  await app.follow(loner);
  expect((await app.feed()).status).toBe(503);
  expect(musicbrainz.queries).toEqual([]);
});
