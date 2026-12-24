import { rm } from "node:fs/promises";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  findAlbumByTitleAndArtist,
  findDuplicateTrack,
  findTrackByAlbumAndArtist,
} from "../repositories/acquisitions.ts";
import {
  asRecord,
  asRecordArray,
  jsonRequest as request,
  readJsonObject as readJson,
} from "./test-helpers.ts";
import {
  PEER_TOKEN,
  createTestApp,
  dbTracks,
  makeTrack,
  runDb,
  startFakePeer,
  waitForPeer,
  type FakePeer,
  type TestApp,
} from "./test/federation-kit.ts";

const REMOTE = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1";
const MIXED = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa2";
const LOCAL_TRACK = "cccccccc-cccc-7ccc-8ccc-ccccccccccc1";
const AT = "2026-01-01T00:00:00Z";
const SUBSONIC_AUTH = "u=owner&p=correct%20horse&f=json";

describe("tracks of a server that is off", () => {
  let app: TestApp;
  let peer: FakePeer;
  let remoteId: string;
  let peerId: string;

  const mutate = () => ({ cookie: app.cookie, csrf: app.csrf });

  const post = async (path: string, body: unknown) => {
    const response = await app.handle(request("POST", path, { ...mutate(), body }));
    expect(response.ok, `${path} answered ${response.status}`).toBe(true);
    return readJson(response);
  };

  const get = async (path: string) =>
    readJson(await app.handle(request("GET", path, { cookie: app.cookie })));

  const subsonic = async (method: string, query = "") => {
    const body = await readJson(
      await app.handle(new Request(`http://localhost/rest/${method}?${SUBSONIC_AUTH}${query}`)),
    );
    return asRecord(body["subsonic-response"]);
  };

  const starred = async () => {
    const found = asRecord((await subsonic("getStarred2"))["starred2"]);
    const names = (key: string, field: string) =>
      asRecordArray(found[key] ?? []).map((item) => item[field]);
    return {
      songs: names("song", "title"),
      albums: names("album", "name"),
      artists: names("artist", "name"),
    };
  };

  const albumList = async (query: string) =>
    asRecordArray(
      asRecord((await subsonic("getAlbumList2", query))["albumList2"])["album"] ?? [],
    ).map((album) => ({ name: album["name"], playCount: album["playCount"] ?? 0 }));

  const queryTitles = async (query: string) => {
    const result = await post("/api/v1/query", { query });
    const titles = asRecordArray(result["items"]).map((item) => String(item["title"]));
    expect(result["total"]).toBe(titles.length);
    return titles.toSorted((left, right) => left.localeCompare(right));
  };

  const turnPeerOff = async () => {
    peer.state.mode = "unauthorized";
    await post(`/api/v1/federation/peers/${peerId}/sync`, undefined);
    expect(
      (await dbTracks(app.filename)).filter((track) => track.missing === 0).map((row) => row.title),
    ).toEqual(["Local Song"]);
  };

  beforeEach(async () => {
    app = await createTestApp();
    peer = await startFakePeer({
      tracks: [
        makeTrack(REMOTE, {
          title: "Remote Song",
          artists: ["Remote Only"],
          album: { title: "Remote Album", artist: "Remote Only", coverId: null },
        }),
        makeTrack(MIXED, {
          title: "Mixed Song",
          artists: ["Local Artist"],
          album: { title: "Shared Album", artist: "Local Artist", coverId: null },
        }),
      ],
    });
    const added = await post("/api/v1/federation/peers", {
      name: "PC",
      url: peer.url(),
      token: PEER_TOKEN,
    });
    peerId = String(added["id"]);
    await waitForPeer(app, peerId, (item) => item["tracks"] === 2, "peer import");
    remoteId = (await dbTracks(app.filename)).find((row) => row.title === "Remote Song")?.id ?? "";
    await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO tracks
          (id, title, album_id, duration_ms, path, format, added_at, updated_at)
          SELECT ${LOCAL_TRACK}, 'Local Song', id, 1000, '/music/local.flac', 'flac', ${AT}, ${AT}
          FROM albums WHERE title = 'Shared Album'`;
        yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role)
          SELECT ${LOCAL_TRACK}, id, 0, 'primary' FROM artists WHERE name = 'Local Artist'`;
      }),
    );
  });

  afterEach(async () => {
    await peer.stop();
    await app.dispose();
    await rm(app.root, { recursive: true, force: true });
  });

  test("leave queries and automatic playlists, and keep their place in manual ones", async () => {
    const playlist = await post("/api/v1/playlists", {
      name: "Songs",
      mode: "auto",
      rule: "title:Song",
    });
    const manual = await post("/api/v1/playlists", {
      name: "Manual",
      items: [{ trackId: remoteId }, { trackId: LOCAL_TRACK }],
    });
    const counts = async () => {
      const lists = asRecordArray((await get("/api/v1/playlists"))["items"]);
      const countOf = (id: unknown) => lists.find((item) => item["id"] === id)?.["itemCount"];
      return { automatic: countOf(playlist["id"]), manual: countOf(manual["id"]) };
    };
    expect(await queryTitles("title:Song")).toEqual(["Local Song", "Mixed Song", "Remote Song"]);
    expect(await counts()).toEqual({ automatic: 3, manual: 2 });

    await turnPeerOff();
    expect(await queryTitles("title:Song")).toEqual(["Local Song"]);
    expect(await queryTitles("title:Remote OR title:Mixed")).toEqual([]);
    expect(await counts()).toEqual({ automatic: 1, manual: 2 });
  });

  test("leave Subsonic stars, play counts and genres", async () => {
    const genre = await post("/api/v1/tags", { facet: "genre", slug: "rap", name: "Rap" });
    await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const mixed = sql`(SELECT id FROM tracks WHERE title = 'Mixed Song')`;
        const user = sql`(SELECT id FROM users LIMIT 1)`;
        yield* sql`INSERT INTO track_tags (track_id, tag_id, created_at, updated_at)
          VALUES (${mixed}, ${String(genre["id"])}, ${AT}, ${AT})`;
        yield* sql`INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source, created_at)
          VALUES ('dddddddd-dddd-7ddd-8ddd-ddddddddddd1', ${user}, ${mixed}, ${AT}, 180000, 'web', ${AT})`;
        yield* sql`INSERT INTO track_favorites (user_id, track_id, created_at)
          VALUES (${user}, ${remoteId}, ${AT}), (${user}, ${LOCAL_TRACK}, ${AT})`;
        yield* sql`INSERT INTO album_stars (user_id, album_id, created_at)
          SELECT ${user}, id, ${AT} FROM albums`;
        yield* sql`INSERT INTO artist_stars (user_id, artist_id, created_at)
          SELECT ${user}, id, ${AT} FROM artists`;
      }),
    );
    expect((await starred()).songs).toHaveLength(2);
    expect(await albumList("&type=frequent")).toEqual([{ name: "Shared Album", playCount: 1 }]);
    expect(await albumList("&type=byGenre&genre=Rap")).toHaveLength(1);

    await turnPeerOff();
    expect(await starred()).toEqual({
      songs: ["Local Song"],
      albums: ["Shared Album"],
      artists: ["Local Artist"],
    });
    expect(await albumList("&type=frequent")).toEqual([]);
    expect(await albumList("&type=byGenre&genre=Rap")).toEqual([]);
    expect(await albumList("&type=newest")).toEqual([{ name: "Shared Album", playCount: 0 }]);
  });

  test("leave the artists related to another one", async () => {
    const genre = await post("/api/v1/tags", { facet: "genre", slug: "rap", name: "Rap" });
    const localArtist = await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO track_tags (track_id, tag_id, created_at, updated_at)
          SELECT id, ${String(genre["id"])}, ${AT}, ${AT} FROM tracks`;
        const rows = yield* sql<{ id: string }>`
          SELECT id FROM artists WHERE name = 'Local Artist'`;
        return rows[0]?.id ?? "";
      }),
    );
    const related = async () => ({
      native: asRecordArray(
        (await get(`/api/v1/artists/${localArtist}/overview`))["relatedArtists"],
      ).map((artist) => artist["name"]),
      subsonic: asRecordArray(
        asRecord((await subsonic("getArtistInfo2", `&id=${localArtist}`))["artistInfo2"])[
          "similarArtist"
        ] ?? [],
      ).map((artist) => artist["name"]),
    });
    expect(await related()).toEqual({ native: ["Remote Only"], subsonic: ["Remote Only"] });
    await turnPeerOff();
    expect(await related()).toEqual({ native: [], subsonic: [] });
  });

  test("can be acquired again", async () => {
    const wanted = { title: "Remote Song", artist: "Remote Only", durationMs: 180_000 };
    const album = { title: "Remote Album", artist: "Remote Only" };
    const owned = () =>
      runDb(
        app.filename,
        Effect.gen(function* () {
          return {
            track: (yield* findDuplicateTrack(wanted))._tag,
            album: (yield* findAlbumByTitleAndArtist(album))._tag,
            acquired: (yield* findTrackByAlbumAndArtist({
              album: album.title,
              artist: album.artist,
            }))._tag,
          };
        }),
      );
    expect(await owned()).toEqual({ track: "Some", album: "Some", acquired: "None" });
    await turnPeerOff();
    expect(await owned()).toEqual({ track: "None", album: "None", acquired: "None" });
  });
});
