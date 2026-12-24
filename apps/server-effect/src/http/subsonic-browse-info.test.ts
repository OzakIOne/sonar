import { writeFile } from "node:fs/promises";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import {
  createSubsonicTestApp,
  ids,
  rotateSubsonicPassword,
  type SubsonicTestApp,
} from "./test/subsonic-kit.ts";

const ErrorShape = Schema.Struct({ code: Schema.Number, message: Schema.String });

const SongShape = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  isVideo: Schema.optionalKey(Schema.Boolean),
  bpm: Schema.optionalKey(Schema.Number),
  explicitStatus: Schema.optionalKey(Schema.String),
  moods: Schema.optionalKey(Schema.Array(Schema.String)),
  replayGain: Schema.optionalKey(
    Schema.Struct({
      trackGain: Schema.optionalKey(Schema.Number),
      trackPeak: Schema.optionalKey(Schema.Number),
    }),
  ),
  albumArtists: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  ),
  averageRating: Schema.optionalKey(Schema.Number),
});

const ResponseBody = Schema.Struct({
  status: Schema.Literals(["ok", "failed"]),
  error: Schema.optionalKey(ErrorShape),
  openSubsonicExtensions: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String, versions: Schema.Array(Schema.Number) })),
  ),
  tokenInfo: Schema.optionalKey(Schema.Struct({ username: Schema.String })),
  license: Schema.optionalKey(Schema.Struct({ valid: Schema.Boolean })),
  indexes: Schema.optionalKey(
    Schema.Struct({
      lastModified: Schema.Number,
      ignoredArticles: Schema.String,
      index: Schema.optionalKey(Schema.Array(Schema.Unknown)),
    }),
  ),
  directory: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      child: Schema.Array(Schema.Struct({ id: Schema.String, isDir: Schema.Boolean })),
    }),
  ),
  song: Schema.optionalKey(SongShape),
  searchResult: Schema.optionalKey(
    Schema.Struct({
      offset: Schema.Number,
      totalHits: Schema.Number,
      match: Schema.Array(SongShape),
    }),
  ),
  searchResult2: Schema.optionalKey(
    Schema.Struct({
      artist: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
      album: Schema.Array(Schema.Struct({ id: Schema.String, isDir: Schema.Boolean })),
      song: Schema.Array(SongShape),
    }),
  ),
  artistInfo: Schema.optionalKey(
    Schema.Struct({
      musicBrainzId: Schema.optionalKey(Schema.String),
      similarArtist: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
    }),
  ),
  artistInfo2: Schema.optionalKey(
    Schema.Struct({
      musicBrainzId: Schema.optionalKey(Schema.String),
      similarArtist: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
    }),
  ),
  albumInfo: Schema.optionalKey(
    Schema.Struct({ musicBrainzId: Schema.optionalKey(Schema.String) }),
  ),
  similarSongs: Schema.optionalKey(Schema.Struct({ song: Schema.Array(SongShape) })),
  similarSongs2: Schema.optionalKey(Schema.Struct({ song: Schema.Array(SongShape) })),
  topSongs: Schema.optionalKey(Schema.Struct({ song: Schema.Array(SongShape) })),
  lyrics: Schema.optionalKey(
    Schema.Struct({
      artist: Schema.optionalKey(Schema.String),
      title: Schema.optionalKey(Schema.String),
      value: Schema.optionalKey(Schema.String),
    }),
  ),
  videos: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  podcasts: Schema.optionalKey(Schema.Struct({ channel: Schema.Array(Schema.Unknown) })),
  newestPodcasts: Schema.optionalKey(Schema.Struct({ episode: Schema.Array(Schema.Unknown) })),
  chatMessages: Schema.optionalKey(Schema.Struct({ chatMessage: Schema.Array(Schema.Unknown) })),
});

const decodeEnvelope = Schema.decodeUnknownSync(
  Schema.Struct({ "subsonic-response": ResponseBody }),
);

const subsonicJson = async (app: SubsonicTestApp, path: string, apiKey: string) => {
  const separator = path.includes("?") ? "&" : "?";
  const response = await app.handle(
    new Request(`http://localhost/rest/${path}${separator}f=json&apiKey=${apiKey}`),
  );
  expect(response.status).toBe(200);
  return decodeEnvelope(await response.json())["subsonic-response"];
};

const subsonicXml = async (app: SubsonicTestApp, path: string, apiKey: string) => {
  const separator = path.includes("?") ? "&" : "?";
  const response = await app.handle(
    new Request(`http://localhost/rest/${path}${separator}apiKey=${apiKey}`),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/xml");
  return response.text();
};

describe("Subsonic browse, info, search, lyrics, and fields", () => {
  let app: SubsonicTestApp;
  let ownerKey = "";

  beforeAll(async () => {
    app = await createSubsonicTestApp();
    ownerKey = await rotateSubsonicPassword(app, app.owner);
    await Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE tracks
          SET loudness_lufs = -14, loudness_peak_db = -1, explicit = 1, bpm = 124
          WHERE id = ${ids.track}`;
        yield* sql`UPDATE artists SET mbid = '11111111-1111-7111-8111-111111111111'
          WHERE id = ${ids.artist}`;
        yield* sql`UPDATE albums SET mbid = '22222222-2222-7222-8222-222222222222'
          WHERE id = ${ids.album}`;
        yield* sql`INSERT INTO tags (id, facet_id, slug, name, hidden, created_at)
          VALUES ('tag-mood-night', 'fct_mood', 'nocturne', 'Nocturne', 0, '2026-01-01T00:00:00Z'),
                 ('tag-genre-electro', 'fct_genre', 'electro', 'Electro', 0, '2026-01-01T00:00:00Z')`;
        yield* sql`INSERT INTO track_tags (track_id, tag_id, source, created_at, updated_at)
          VALUES (${ids.track}, 'tag-mood-night', 'manual', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                 (${ids.track}, 'tag-genre-electro', 'manual', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                 (${ids.otherTrack}, 'tag-genre-electro', 'manual', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
        yield* sql`INSERT INTO artist_tags (artist_id, tag_id, source, created_at, updated_at)
          VALUES (${ids.artist}, 'tag-genre-electro', 'manual', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
                 (${ids.otherArtist}, 'tag-genre-electro', 'manual', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
        const rows = yield* sql<{ path: string }>`SELECT path FROM tracks WHERE id = ${ids.track}`;
        const trackPath = rows[0]?.path;
        if (trackPath !== undefined) {
          yield* Effect.promise(() =>
            writeFile(
              trackPath.replace(/\.[^.]+$/, ".lrc"),
              "[00:01.00]First line\n[00:05.00]Second line\n",
            ),
          );
        }
      }).pipe(Effect.provide(databaseLayer({ filename: app.filename }))),
    );
  });

  afterAll(async () => {
    await app.dispose();
  });

  test("tokenInfo and getOpenSubsonicExtensions advertise exact capabilities", async () => {
    const ext = await subsonicJson(app, "getOpenSubsonicExtensions", ownerKey);
    expect(ext.status).toBe("ok");
    expect(ext.openSubsonicExtensions).toEqual([
      { name: "formPost", versions: [1] },
      { name: "apiKeyAuthentication", versions: [1] },
      { name: "songLyrics", versions: [1] },
      { name: "indexBasedQueue", versions: [1] },
      { name: "topSongsByArtistId", versions: [1] },
      { name: "transcodeOffset", versions: [1] },
    ]);

    const info = await subsonicJson(app, "tokenInfo", ownerKey);
    expect(info.status).toBe("ok");
    expect(info.tokenInfo).toEqual({ username: "owner" });

    const xml = await subsonicXml(app, "tokenInfo", ownerKey);
    expect(xml).toContain('<tokenInfo username="owner"/>');
  });

  test("getIndexes respects ifModifiedSince and getMusicDirectory handles folder 1", async () => {
    const full = await subsonicJson(app, "getIndexes", ownerKey);
    expect(full.status).toBe("ok");
    expect(Array.isArray(full.indexes?.index)).toBe(true);

    const cached = await subsonicJson(
      app,
      `getIndexes?ifModifiedSince=${Date.now() + 60_000}`,
      ownerKey,
    );
    expect(cached.status).toBe("ok");
    expect(cached.indexes?.index).toBeUndefined();

    const rootDir = await subsonicJson(app, "getMusicDirectory?id=1", ownerKey);
    expect(rootDir.status).toBe("ok");
    expect(rootDir.directory?.id).toBe("1");
    expect(rootDir.directory?.child.length).toBeGreaterThanOrEqual(2);
    expect(rootDir.directory?.child.every((entry) => entry.isDir === true)).toBe(true);
  });

  test("getSong exposes OpenSubsonic fields without averageRating", async () => {
    const body = await subsonicJson(app, `getSong?id=${ids.track}`, ownerKey);
    expect(body.status).toBe("ok");
    expect(body.song?.isVideo).toBe(false);
    expect(body.song?.bpm).toBe(124);
    expect(body.song?.explicitStatus).toBe("explicit");
    expect(body.song?.moods).toEqual(["Nocturne"]);
    expect(body.song?.replayGain).toEqual({ trackGain: -4, trackPeak: 0.891251 });
    expect(body.song?.averageRating).toBeUndefined();
    expect(Array.isArray(body.song?.albumArtists)).toBe(true);

    const xml = await subsonicXml(app, `getSong?id=${ids.track}`, ownerKey);
    expect(xml).toContain('bpm="124"');
    expect(xml).toContain('<replayGain trackGain="-4" trackPeak="0.891251"/>');
    expect(xml).toContain("<moods>Nocturne</moods>");
  });

  test("search and search2 return legacy shapes", async () => {
    const legacy = await subsonicJson(app, "search?any=Nuit", ownerKey);
    expect(legacy.status).toBe("ok");
    expect(legacy.searchResult?.totalHits).toBeGreaterThanOrEqual(1);
    expect(legacy.searchResult?.match.some((item) => item.id === ids.track)).toBe(true);

    const s2 = await subsonicJson(app, "search2?query=Nuit", ownerKey);
    expect(s2.status).toBe("ok");
    expect(s2.searchResult2?.song.some((item) => item.id === ids.track)).toBe(true);
  });

  test("getLicense returns a valid license in JSON and XML", async () => {
    const license = await subsonicJson(app, "getLicense", ownerKey);
    expect(license.status).toBe("ok");
    expect(license.license).toEqual({ valid: true });

    const licenseXml = await subsonicXml(app, "getLicense", ownerKey);
    expect(licenseXml).toContain('<license valid="true"/>');
  });

  test("getArtistInfo exposes musicBrainzId and similarArtist", async () => {
    const artistInfo = await subsonicJson(app, `getArtistInfo?id=${ids.artist}`, ownerKey);
    expect(artistInfo.status).toBe("ok");
    expect(artistInfo.artistInfo?.musicBrainzId).toBe("11111111-1111-7111-8111-111111111111");
    expect(
      artistInfo.artistInfo?.similarArtist.some((artist) => artist.id === ids.otherArtist),
    ).toBe(true);

    const artistInfoXml = await subsonicXml(app, `getArtistInfo?id=${ids.artist}`, ownerKey);
    expect(artistInfoXml).toContain('musicBrainzId="11111111-1111-7111-8111-111111111111"');
  });

  test("getAlbumInfo2 exposes musicBrainzId and rejects unknown albums with code 70", async () => {
    const albumInfo = await subsonicJson(app, `getAlbumInfo2?id=${ids.album}`, ownerKey);
    expect(albumInfo.status).toBe("ok");
    expect(albumInfo.albumInfo?.musicBrainzId).toBe("22222222-2222-7222-8222-222222222222");

    const unknown = await subsonicJson(app, "getAlbumInfo2?id=unknown-album", ownerKey);
    expect(unknown.status).toBe("failed");
    expect(unknown.error?.code).toBe(70);
  });

  test("getSimilarSongs2 returns songs for track and artist ids and rejects unknown ids", async () => {
    const byTrack = await subsonicJson(app, `getSimilarSongs2?id=${ids.track}`, ownerKey);
    expect(byTrack.status).toBe("ok");
    expect(byTrack.similarSongs2?.song.some((song) => song.id === ids.otherTrack)).toBe(true);

    const byArtist = await subsonicJson(app, `getSimilarSongs2?id=${ids.artist}`, ownerKey);
    expect(byArtist.status).toBe("ok");
    expect(byArtist.similarSongs2?.song.some((song) => song.id === ids.otherTrack)).toBe(true);

    const unknown = await subsonicJson(app, "getSimilarSongs2?id=unknown-item", ownerKey);
    expect(unknown.status).toBe("failed");
    expect(unknown.error?.code).toBe(70);
  });

  test("artist/album info, similar songs, top songs, and legacy lyrics work in XML and JSON", async () => {
    const info2 = await subsonicJson(app, `getArtistInfo2?id=${ids.artist}`, ownerKey);
    expect(info2.status).toBe("ok");
    expect(info2.artistInfo2?.similarArtist.some((artist) => artist.id === ids.otherArtist)).toBe(
      true,
    );

    const albumInfo = await subsonicJson(app, `getAlbumInfo?id=${ids.track}`, ownerKey);
    expect(albumInfo.status).toBe("ok");
    expect(albumInfo.albumInfo).toBeDefined();

    const similar = await subsonicJson(app, `getSimilarSongs?id=${ids.track}`, ownerKey);
    expect(similar.status).toBe("ok");
    expect(similar.similarSongs?.song.some((song) => song.id === ids.otherTrack)).toBe(true);

    const topById = await subsonicJson(app, `getTopSongs?id=${ids.artist}`, ownerKey);
    expect(topById.status).toBe("ok");
    expect((topById.topSongs?.song.length ?? 0) >= 1).toBe(true);

    const topUnknownName = await subsonicJson(app, "getTopSongs?artist=Nobody", ownerKey);
    expect(topUnknownName.status).toBe("ok");
    expect(topUnknownName.topSongs).toEqual({ song: [] });

    const topUnknownId = await subsonicJson(app, "getTopSongs?id=unknown-artist", ownerKey);
    expect(topUnknownId.status).toBe("failed");
    expect(topUnknownId.error?.code).toBe(70);

    const lyrics = await subsonicJson(app, "getLyrics?title=Nuit%20Blanche", ownerKey);
    expect(lyrics.status).toBe("ok");
    expect(lyrics.lyrics?.value).toContain("First line");

    const lyricsXml = await subsonicXml(app, "getLyrics?title=Nuit%20Blanche", ownerKey);
    expect(lyricsXml).toContain("First line");
  });

  test("empty and refused methods return documented status and error codes", async () => {
    expect((await subsonicJson(app, "getVideos", ownerKey)).videos).toEqual({});
    expect((await subsonicJson(app, "getPodcasts", ownerKey)).podcasts).toEqual({ channel: [] });
    expect((await subsonicJson(app, "getNewestPodcasts", ownerKey)).newestPodcasts).toEqual({
      episode: [],
    });
    expect((await subsonicJson(app, "getChatMessages", ownerKey)).chatMessages).toEqual({
      chatMessage: [],
    });

    const jukebox = await subsonicJson(app, "jukeboxControl?action=status", ownerKey);
    expect(jukebox.status).toBe("failed");
    expect(jukebox.error?.code).toBe(50);

    const avatar = await subsonicJson(app, "getAvatar?username=owner", ownerKey);
    expect(avatar.status).toBe("failed");
    expect(avatar.error?.code).toBe(70);

    const hls = await subsonicJson(app, `hls?id=${ids.track}`, ownerKey);
    expect(hls.status).toBe("failed");
    expect(hls.error?.code).toBe(0);
  });
});
