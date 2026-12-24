import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { jsonRequest, readJsonObject } from "./test-helpers.ts";
import {
  createSubsonicTestApp,
  ids,
  rotateSubsonicPassword,
  type SubsonicTestApp,
} from "./test/subsonic-kit.ts";

const execFileAsync = promisify(execFile);

const audioSeconds = async (response: Response): Promise<number> => {
  const directory = await mkdtemp(join(tmpdir(), "sonar-audio-"));
  const path = join(directory, "audio");
  await writeFile(path, new Uint8Array(await response.arrayBuffer()));
  const probe = await execFileAsync("ffprobe", [
    ..."-v error -show_entries format=duration -of csv=p=0".split(" "),
    path,
  ]);
  await rm(directory, { recursive: true });
  return Number(probe.stdout);
};

const Child = Schema.Struct({
  id: Schema.String,
  parent: Schema.String,
  isDir: Schema.Literal(false),
  title: Schema.String,
  album: Schema.String,
  artist: Schema.String,
  duration: Schema.Number,
  suffix: Schema.String,
  contentType: Schema.String,
  type: Schema.Literal("music"),
  starred: Schema.optionalKey(Schema.String),
  genre: Schema.optionalKey(Schema.String),
});

const AlbumId3 = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  artist: Schema.String,
  songCount: Schema.Number,
  duration: Schema.Number,
  created: Schema.String,
  genre: Schema.optionalKey(Schema.String),
  song: Schema.optionalKey(Schema.Array(Child)),
});

const ArtistId3 = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  albumCount: Schema.Number,
  album: Schema.optionalKey(Schema.Array(AlbumId3)),
});

const Playlist = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  owner: Schema.String,
  songCount: Schema.Number,
  readonly: Schema.Boolean,
  entry: Schema.optionalKey(Schema.Array(Child)),
});

const Body = Schema.Struct({
  status: Schema.Literals(["ok", "failed"]),
  error: Schema.optionalKey(Schema.Struct({ code: Schema.Number, message: Schema.String })),
  artists: Schema.optionalKey(
    Schema.Struct({
      index: Schema.Array(Schema.Struct({ name: Schema.String, artist: Schema.Array(ArtistId3) })),
    }),
  ),
  artist: Schema.optionalKey(ArtistId3),
  album: Schema.optionalKey(AlbumId3),
  song: Schema.optionalKey(Child),
  directory: Schema.optionalKey(
    Schema.Struct({ id: Schema.String, name: Schema.String, child: Schema.Array(Schema.Unknown) }),
  ),
  albumList2: Schema.optionalKey(Schema.Struct({ album: Schema.Array(AlbumId3) })),
  albumList: Schema.optionalKey(
    Schema.Struct({
      album: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          isDir: Schema.Literal(true),
          title: Schema.String,
          name: Schema.String,
          songCount: Schema.Number,
          duration: Schema.Number,
          created: Schema.String,
        }),
      ),
    }),
  ),
  randomSongs: Schema.optionalKey(Schema.Struct({ song: Schema.Array(Child) })),
  searchResult3: Schema.optionalKey(
    Schema.Struct({
      artist: Schema.Array(ArtistId3),
      album: Schema.Array(AlbumId3),
      song: Schema.Array(Child),
    }),
  ),
  genres: Schema.optionalKey(
    Schema.Struct({
      genre: Schema.Array(
        Schema.Struct({
          value: Schema.String,
          songCount: Schema.Number,
          albumCount: Schema.Number,
        }),
      ),
    }),
  ),
  songsByGenre: Schema.optionalKey(Schema.Struct({ song: Schema.Array(Child) })),
  starred2: Schema.optionalKey(
    Schema.Struct({
      artist: Schema.Array(ArtistId3),
      album: Schema.Array(AlbumId3),
      song: Schema.Array(Child),
    }),
  ),
  playlists: Schema.optionalKey(Schema.Struct({ playlist: Schema.Array(Playlist) })),
  playlist: Schema.optionalKey(Playlist),
  lyricsList: Schema.optionalKey(Schema.Struct({ structuredLyrics: Schema.Array(Schema.Unknown) })),
  user: Schema.optionalKey(Schema.Struct({ username: Schema.String, adminRole: Schema.Boolean })),
  musicFolders: Schema.optionalKey(
    Schema.Struct({
      musicFolder: Schema.Array(Schema.Struct({ id: Schema.Number, name: Schema.String })),
    }),
  ),
});

const decodeBody = Schema.decodeUnknownSync(Schema.Struct({ "subsonic-response": Body }));

describe("Subsonic library surface", () => {
  let app: SubsonicTestApp;
  let ownerAuth = "";
  const memberAuth = `u=member&p=${encodeURIComponent("member horse")}`;

  const raw = (
    method: string,
    query: string,
    auth = ownerAuth,
    headers: Readonly<Record<string, string>> = {},
  ) =>
    app.handle(new Request(`http://localhost/rest/${method}.view?${auth}&${query}`, { headers }));

  const call = async (method: string, query = "", auth = ownerAuth) => {
    const response = await raw(method, `f=json&${query}`, auth);
    expect(response.status).toBe(200);
    return decodeBody(await response.json())["subsonic-response"];
  };

  const ok = async (method: string, query = "", auth = ownerAuth) => {
    const body = await call(method, query, auth);
    expect(body.error, `${method}?${query}`).toBeUndefined();
    return body;
  };

  const errorOf = async (method: string, query = "", auth = ownerAuth) =>
    (await call(method, query, auth)).error?.code;

  beforeAll(async () => {
    app = await createSubsonicTestApp();
    ownerAuth = `apiKey=${await rotateSubsonicPassword(app, app.owner)}`;
  });

  afterAll(async () => {
    await app.dispose();
  });

  test("browses artists, albums and songs by ID3", async () => {
    const folders = await ok("getMusicFolders");
    expect(folders.musicFolders?.musicFolder).toEqual([{ id: 1, name: "Sonar" }]);
    const artists = await ok("getArtists");
    expect(artists.artists?.index.map((index) => index.name)).toEqual(["A", "Q"]);
    const artist = await ok("getArtist", `id=${ids.artist}`);
    expect(artist.artist?.album?.map((album) => album.id)).toEqual([ids.album]);
    const album = await ok("getAlbum", `id=${ids.album}`);
    expect(album.album?.song?.map((song) => song.title)).toEqual(["Nuit Blanche", "Aube"]);
    expect(album.album).toMatchObject({ songCount: 2, artist: "QB9" });
    const song = await ok("getSong", `id=${ids.otherTrack}`);
    expect(song.song).toMatchObject({ suffix: "flac", genre: "Rap français" });
    expect(await errorOf("getAlbum", "id=00000000-0000-7000-8000-00000000dead")).toBe(70);
    expect(await errorOf("getSong")).toBe(10);
  });

  test("renders nested XML with attributes and repeated elements", async () => {
    const response = await raw("getArtists", "");
    const xml = await response.text();
    expect(xml).toContain('<index name="A"><artist id="' + ids.otherArtist + '" name="Ärsenik"');
    expect(xml).toContain('<index name="Q">');
    const genres = await (await raw("getGenres", "")).text();
    expect(genres).toContain('<genre songCount="1" albumCount="1">Rap français</genre>');
  });

  test("walks the folder view from artist to album", async () => {
    const artist = await ok("getMusicDirectory", `id=${ids.artist}`);
    expect(artist.directory).toMatchObject({ id: ids.artist, name: "QB9" });
    expect(artist.directory?.child).toEqual([
      expect.objectContaining({
        id: ids.album,
        isDir: true,
        title: "Nuit Blanche",
        name: "Nuit Blanche",
      }),
    ]);
    const album = await ok("getMusicDirectory", `id=${ids.album}`);
    expect(album.directory?.child).toHaveLength(2);
    expect(await errorOf("getMusicDirectory", "id=unknown")).toBe(70);
  });

  test("lists albums by type", async () => {
    const newest = await ok("getAlbumList2", "type=newest");
    expect(newest.albumList2?.album.map((album) => album.id)).toEqual([ids.otherAlbum, ids.album]);
    const byName = await ok("getAlbumList2", "type=alphabeticalByName&size=1");
    expect(byName.albumList2?.album.map((album) => album.name)).toEqual(["Nuit Blanche"]);
    const byYear = await ok("getAlbumList2", "type=byYear&fromYear=2000&toYear=2030");
    expect(byYear.albumList2?.album.map((album) => album.id)).toEqual([ids.album]);
    const byGenre = await ok("getAlbumList2", "type=byGenre&genre=rap%20fran%C3%A7ais");
    expect(byGenre.albumList2?.album.map((album) => album.id)).toEqual([ids.otherAlbum]);
    const starred = await ok("getAlbumList2", "type=starred");
    expect(starred.albumList2?.album).toEqual([]);
    expect(await errorOf("getAlbumList2")).toBe(10);
    expect(await errorOf("getAlbumList2", "type=byYear")).toBe(10);
    expect(await errorOf("getAlbumList2", "type=byYear&fromYear=2000")).toBe(10);
    expect(await errorOf("getAlbumList2", "type=nope")).toBe(0);
    expect(await errorOf("getAlbumList2", "type=newest&size=-1")).toBe(0);
  });

  test("names each album of the folder album list like an AlbumID3", async () => {
    const list = await ok("getAlbumList", "type=alphabeticalByName");
    expect(list.albumList?.album).toEqual([
      expect.objectContaining({
        id: ids.album,
        isDir: true,
        title: "Nuit Blanche",
        name: "Nuit Blanche",
      }),
      expect.objectContaining({
        id: ids.otherAlbum,
        isDir: true,
        title: "Quelques gouttes",
        name: "Quelques gouttes",
      }),
    ]);
  });

  test("searches accent-insensitively and lists everything on an empty query", async () => {
    const found = await ok("search3", "query=arsenik");
    expect(found.searchResult3?.artist.map((artist) => artist.id)).toEqual([ids.otherArtist]);
    const all = await ok("search3", 'query=""&songCount=10');
    expect(all.searchResult3?.song).toHaveLength(3);
    expect(all.searchResult3?.album).toHaveLength(2);
    const random = await ok("getRandomSongs", "size=2");
    expect(random.randomSongs?.song).toHaveLength(2);
  });

  test("exposes genre facet tags", async () => {
    const genres = await ok("getGenres");
    expect(genres.genres?.genre).toEqual([{ value: "Rap français", songCount: 1, albumCount: 1 }]);
    const songs = await ok("getSongsByGenre", "genre=Rap%20fran%C3%A7ais");
    expect(songs.songsByGenre?.song.map((song) => song.id)).toEqual([ids.otherTrack]);
    expect(await errorOf("getSongsByGenre", "genre=jazz")).toBe(70);
  });

  test("streams the original with Range and transcodes on request", async () => {
    const full = await raw("stream", `id=${ids.track}`);
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("audio/flac");
    expect((await full.arrayBuffer()).byteLength).toBe(app.audioSize);
    const partial = await raw("stream", `id=${ids.track}`, ownerAuth, { range: "bytes=0-99" });
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe(`bytes 0-99/${app.audioSize}`);
    const aac = await raw("stream", `id=${ids.track}&format=mp3&maxBitRate=128`);
    expect(aac.headers.get("content-type")).toBe("audio/mp4");
    expect((await aac.arrayBuffer()).byteLength).toBeGreaterThan(0);
    const generous = await raw("stream", `id=${ids.track}&maxBitRate=2000`);
    expect(generous.headers.get("content-type")).toBe("audio/flac");
    const limited = await raw("stream", `id=${ids.track}&maxBitRate=96`);
    expect(limited.headers.get("content-type")).toBe("audio/mp4");
    const opus = await raw("stream", `id=${ids.track}&format=opus`);
    expect(opus.headers.get("content-type")).toBe("audio/ogg");
    const download = await raw("download", `id=${ids.track}`);
    expect(download.headers.get("content-disposition")).toContain("attachment");
    const missing = decodeBody(await (await raw("stream", "id=nope&f=json")).json());
    expect(missing["subsonic-response"].error?.code).toBe(70);
  });

  test("starts a transcode at timeOffset and leaves the original whole", async () => {
    for (const format of ["mp3", "opus"]) {
      const whole = await raw("stream", `id=${ids.track}&format=${format}`);
      const cut = await raw("stream", `id=${ids.track}&format=${format}&timeOffset=1`);
      expect(cut.status).toBe(200);
      expect(cut.headers.get("content-type")).toBe(whole.headers.get("content-type"));
      expect(cut.headers.get("etag")).not.toBe(whole.headers.get("etag"));
      expect(await audioSeconds(whole)).toBeCloseTo(2, 1);
      expect(await audioSeconds(cut)).toBeCloseTo(1, 1);
      const past = await raw("stream", `id=${ids.track}&format=${format}&timeOffset=9999`);
      expect(past.headers.get("etag")).toBe(cut.headers.get("etag"));
      expect(await audioSeconds(past)).toBeCloseTo(1, 1);
    }
    const partial = await raw("stream", `id=${ids.track}&format=opus&timeOffset=1`, ownerAuth, {
      range: "bytes=0-9",
    });
    expect(partial.status).toBe(206);
    const original = await raw("stream", `id=${ids.track}&timeOffset=1`);
    expect((await original.arrayBuffer()).byteLength).toBe(app.audioSize);
    expect(await errorOf("stream", `id=${ids.track}&format=opus&timeOffset=-1`)).toBe(0);
  });

  test("answers identical transcodes requested at the same time", async () => {
    const answers = await Promise.all(
      Array.from({ length: 6 }, () =>
        raw("stream", `id=${ids.secondTrack}&format=opus&maxBitRate=96&timeOffset=1`),
      ),
    );
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(answers.map((answer) => answer.headers.get("content-type"))).toEqual(
      answers.map(() => "audio/ogg"),
    );
  });

  test("serves cover art by album or song id, resized on demand", async () => {
    const original = await raw("getCoverArt", `id=${ids.album}`);
    expect(original.status).toBe(200);
    expect(original.headers.get("content-type")).toBe("image/jpeg");
    const originalSize = (await original.arrayBuffer()).byteLength;
    const resized = await raw("getCoverArt", `id=${ids.track}&size=32`);
    expect(resized.headers.get("content-type")).toBe("image/jpeg");
    expect((await resized.arrayBuffer()).byteLength).toBeLessThan(originalSize);
    expect(await errorOf("getCoverArt", `id=${ids.otherAlbum}`)).toBe(70);
  });

  test("answers empty lyrics when none exist", async () => {
    const lyrics = await ok("getLyricsBySongId", `id=${ids.track}`);
    expect(lyrics.lyricsList?.structuredLyrics).toEqual([]);
  });

  test("keeps stars per account and refuses album stars", async () => {
    await ok("star", `id=${ids.track}&id=${ids.otherTrack}`);
    const starred = await ok("getStarred2");
    expect(starred.starred2?.song.map((song) => song.id).sort()).toEqual(
      [ids.track, ids.otherTrack].sort(),
    );
    expect((await ok("getSong", `id=${ids.track}`)).song?.starred).toBeDefined();
    const memberStarred = await ok("getStarred2", "", memberAuth);
    expect(memberStarred.starred2?.song).toEqual([]);
    const favorite = await app.handle(
      jsonRequest("GET", `/api/v1/tracks/${ids.track}`, { cookie: app.owner.cookie }),
    );
    expect((await readJsonObject(favorite))["favorite"]).toBe(true);
    await ok("unstar", `id=${ids.otherTrack}`);
    expect((await ok("getStarred2")).starred2?.song.map((song) => song.id)).toEqual([ids.track]);
    await ok("star", `albumId=${ids.album}`);
    expect((await ok("getStarred2")).starred2?.album.map((album) => album.id)).toEqual([ids.album]);
    await ok("unstar", `albumId=${ids.album}`);
    expect(await errorOf("star", "id=nope")).toBe(70);
  });

  test("records submissions as plays and ignores now-playing", async () => {
    await ok("scrobble", `id=${ids.secondTrack}&submission=false`);
    const before = await app.handle(
      jsonRequest("GET", "/api/v1/scrobbles", { cookie: app.member.cookie }),
    );
    expect((await readJsonObject(before))["total"]).toBe(0);
    await ok("scrobble", `id=${ids.secondTrack}&time=1767225600000`, memberAuth);
    const after = await app.handle(
      jsonRequest("GET", "/api/v1/scrobbles", { cookie: app.member.cookie }),
    );
    const body = await readJsonObject(after);
    expect(body["total"]).toBe(1);
    expect(JSON.stringify(body["items"])).toContain("2026-01-01T00:00:00Z");
    const owner = await app.handle(
      jsonRequest("GET", "/api/v1/scrobbles", { cookie: app.owner.cookie }),
    );
    expect((await readJsonObject(owner))["total"]).toBe(0);
    const outOfRange = await call("scrobble", `id=${ids.secondTrack}&time=100000000000000000`);
    expect(outOfRange.status).toBe("ok");
  });

  test("manages manual playlists and isolates them per account", async () => {
    const created = await ok(
      "createPlaylist",
      `name=Route&songId=${ids.track}&songId=${ids.otherTrack}`,
    );
    const playlistId = created.playlist?.id ?? "";
    expect(created.playlist).toMatchObject({ name: "Route", owner: "owner", readonly: false });
    expect(created.playlist?.entry?.map((entry) => entry.id)).toEqual([ids.track, ids.otherTrack]);
    await ok(
      "updatePlaylist",
      `playlistId=${playlistId}&name=Route%202&songIndexToRemove=0&songIdToAdd=${ids.secondTrack}`,
    );
    const updated = await ok("getPlaylist", `id=${playlistId}`);
    expect(updated.playlist?.name).toBe("Route 2");
    expect(updated.playlist?.entry?.map((entry) => entry.id)).toEqual([
      ids.otherTrack,
      ids.secondTrack,
    ]);
    const listed = await ok("getPlaylists");
    expect(listed.playlists?.playlist.map((playlist) => playlist.id)).toEqual([playlistId]);
    expect((await ok("getPlaylists", "", memberAuth)).playlists?.playlist).toEqual([]);
    expect(await errorOf("getPlaylist", `id=${playlistId}`, memberAuth)).toBe(70);
    expect(await errorOf("deletePlaylist", `id=${playlistId}`, memberAuth)).toBe(70);
    expect(await errorOf("getPlaylists", "username=member")).toBe(50);

    const album = await app.handle(
      jsonRequest("GET", `/api/v1/albums/${ids.album}`, { cookie: app.owner.cookie }),
    );
    const coverId = String((await readJsonObject(album))["coverId"]);
    const covered = await app.handle(
      jsonRequest("PATCH", `/api/v1/playlists/${playlistId}`, {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
        body: { coverId },
      }),
    );
    expect(covered.status).toBe(200);
    expect((await raw("getCoverArt", `id=${playlistId}`)).headers.get("content-type")).toBe(
      "image/jpeg",
    );
    expect(await errorOf("getCoverArt", `id=${playlistId}`, memberAuth)).toBe(70);

    const rule = await app.handle(
      jsonRequest("POST", "/api/v1/playlists", {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
        body: { name: "Rap", mode: "auto", rule: "genre:rap-francais" },
      }),
    );
    const ruleId = String((await readJsonObject(rule))["id"]);
    const resolved = await ok("getPlaylist", `id=${ruleId}`);
    expect(resolved.playlist?.readonly).toBe(true);
    expect(resolved.playlist?.entry?.map((entry) => entry.id)).toEqual([ids.otherTrack]);
    expect(await errorOf("updatePlaylist", `playlistId=${ruleId}&name=x`)).toBe(50);

    await ok("deletePlaylist", `id=${playlistId}`);
    expect(await errorOf("getPlaylist", `id=${playlistId}`)).toBe(70);
  });

  test("reads users within the account boundary", async () => {
    expect((await ok("getUser", "username=owner")).user).toMatchObject({ adminRole: true });
    expect((await ok("getUser", "username=member")).user).toMatchObject({ adminRole: false });
    expect(await errorOf("getUser", "username=owner", memberAuth)).toBe(50);
    expect(await errorOf("getUser", "username=ghost")).toBe(70);
  });
});
