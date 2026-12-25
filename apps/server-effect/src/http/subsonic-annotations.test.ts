import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { SubsonicNowPlaying } from "../subsonic/now-playing.ts";
import { jsonRequest, readJsonObject } from "./test-helpers.ts";
import {
  createSubsonicTestApp,
  ids,
  rotateSubsonicPassword,
  type SubsonicTestApp,
} from "./test/subsonic-kit.ts";

const ErrorShape = Schema.Struct({ code: Schema.Number, message: Schema.String });

const EntityShape = Schema.Struct({
  id: Schema.String,
  starred: Schema.optionalKey(Schema.String),
  userRating: Schema.optionalKey(Schema.Number),
  averageRating: Schema.optionalKey(Schema.Number),
});

const NowPlayingEntry = Schema.Struct({
  id: Schema.String,
  username: Schema.String,
  minutesAgo: Schema.Number,
  playerId: Schema.Number,
  playerName: Schema.String,
});

const PlaylistShape = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  comment: Schema.optionalKey(Schema.String),
  owner: Schema.String,
  readonly: Schema.Boolean,
  entry: Schema.optionalKey(Schema.Array(EntityShape)),
});

const PlaylistIdShape = Schema.Struct({ id: Schema.String });

const ResponseBody = Schema.Struct({
  status: Schema.Literals(["ok", "failed"]),
  error: Schema.optionalKey(ErrorShape),
  song: Schema.optionalKey(EntityShape),
  album: Schema.optionalKey(EntityShape),
  artist: Schema.optionalKey(EntityShape),
  playlist: Schema.optionalKey(PlaylistShape),
  playlists: Schema.optionalKey(Schema.Struct({ playlist: Schema.Array(PlaylistShape) })),
  albumList2: Schema.optionalKey(Schema.Struct({ album: Schema.Array(EntityShape) })),
  starred: Schema.optionalKey(
    Schema.Struct({
      artist: Schema.Array(EntityShape),
      album: Schema.Array(EntityShape),
      song: Schema.Array(EntityShape),
    }),
  ),
  starred2: Schema.optionalKey(
    Schema.Struct({
      artist: Schema.Array(EntityShape),
      album: Schema.Array(EntityShape),
      song: Schema.Array(EntityShape),
    }),
  ),
  nowPlaying: Schema.optionalKey(Schema.Struct({ entry: Schema.Array(NowPlayingEntry) })),
  playQueue: Schema.optionalKey(
    Schema.Struct({
      current: Schema.optionalKey(Schema.String),
      position: Schema.Number,
      username: Schema.String,
      changedBy: Schema.String,
      entry: Schema.Array(EntityShape),
    }),
  ),
  playQueueByIndex: Schema.optionalKey(
    Schema.Struct({
      currentIndex: Schema.optionalKey(Schema.Number),
      position: Schema.Number,
      username: Schema.String,
      changedBy: Schema.String,
      entry: Schema.Array(EntityShape),
    }),
  ),
  bookmarks: Schema.optionalKey(
    Schema.Struct({
      bookmark: Schema.Array(
        Schema.Struct({
          position: Schema.Number,
          username: Schema.String,
          comment: Schema.optionalKey(Schema.String),
          entry: EntityShape,
        }),
      ),
    }),
  ),
});

const decodeEnvelope = Schema.decodeUnknownSync(
  Schema.Struct({ "subsonic-response": ResponseBody }),
);

const callJson = async (app: SubsonicTestApp, path: string, apiKey: string) => {
  const separator = path.includes("?") ? "&" : "?";
  const response = await app.handle(
    new Request(`http://localhost/rest/${path}${separator}f=json&apiKey=${apiKey}`),
  );
  expect(response.status).toBe(200);
  return decodeEnvelope(await response.json())["subsonic-response"];
};

const callXml = async (app: SubsonicTestApp, path: string, apiKey: string) => {
  const separator = path.includes("?") ? "&" : "?";
  const response = await app.handle(
    new Request(`http://localhost/rest/${path}${separator}apiKey=${apiKey}`),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/xml");
  return response.text();
};

const decodePlaylistId = Schema.decodeUnknownSync(PlaylistIdShape);

const createRestPlaylist = async (input: {
  readonly app: SubsonicTestApp;
  readonly session: SubsonicTestApp["owner"];
  readonly name: string;
  readonly mode: "auto" | "hybrid";
  readonly rule: string;
}): Promise<string> => {
  const response = await input.app.handle(
    jsonRequest("POST", "/api/v1/playlists", {
      cookie: input.session.cookie,
      csrf: input.session.csrf,
      body: { name: input.name, mode: input.mode, rule: input.rule },
    }),
  );
  expect(response.status).toBe(201);
  return decodePlaylistId(await readJsonObject(response)).id;
};

describe("Subsonic annotations, now playing, play queues, and bookmarks", () => {
  let app: SubsonicTestApp;
  let ownerKey = "";
  let memberKey = "";

  beforeAll(async () => {
    app = await createSubsonicTestApp();
    ownerKey = await rotateSubsonicPassword(app, app.owner);
    memberKey = await rotateSubsonicPassword(app, app.member);
  });

  afterAll(async () => {
    await app.dispose();
  });

  test("stars albums and artists per account and stays atomic on unknown id", async () => {
    const bad = await callJson(app, `star?albumId=${ids.album}&id=missing-id`, ownerKey);
    expect(bad.status).toBe("failed");
    expect(bad.error?.code).toBe(70);
    expect((await callJson(app, "getStarred2", ownerKey)).starred2?.album).toEqual([]);

    expect(
      (
        await callJson(
          app,
          `star?id=${ids.track}&albumId=${ids.album}&artistId=${ids.artist}`,
          ownerKey,
        )
      ).status,
    ).toBe("ok");

    const s1 = await callJson(app, "getStarred", ownerKey);
    expect(s1.starred?.artist.map((item) => item.id)).toEqual([ids.artist]);
    expect(s1.starred?.album.map((item) => item.id)).toEqual([ids.album]);
    expect(s1.starred?.song.map((item) => item.id)).toEqual([ids.track]);

    const s2 = await callJson(app, "getStarred2", ownerKey);
    expect(s2.starred2?.artist.map((item) => item.id)).toEqual([ids.artist]);
    expect(s2.starred2?.album.map((item) => item.id)).toEqual([ids.album]);
    expect(s2.starred2?.song.map((item) => item.id)).toEqual([ids.track]);

    const starredList = await callJson(app, "getAlbumList2?type=starred", ownerKey);
    expect(starredList.albumList2?.album.map((item) => item.id)).toEqual([ids.album]);

    const memberStarred = await callJson(app, "getStarred2", memberKey);
    expect(memberStarred.starred2).toEqual({ artist: [], album: [], song: [] });

    const xml = await callXml(app, "getStarred2", ownerKey);
    expect(xml).toContain("<starred2>");

    await callJson(app, `unstar?id=${ids.album}&id=${ids.artist}&id=${ids.track}`, ownerKey);
    expect((await callJson(app, "getStarred2", ownerKey)).starred2).toEqual({
      artist: [],
      album: [],
      song: [],
    });
  });

  test("stars nothing when one of the writes fails", async () => {
    const execute = (statement: string) =>
      Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            const sql = yield* SqlClient.SqlClient;
            yield* sql.unsafe(statement);
          }),
          databaseLayer({ filename: app.filename }),
        ),
      );
    await execute(`CREATE TRIGGER refuse_artist_star BEFORE INSERT ON artist_stars
      BEGIN SELECT RAISE(ABORT, 'refused'); END`);
    const query = `star?id=${ids.track}&albumId=${ids.album}&artistId=${ids.artist}`;
    const refused = await callJson(app, query, ownerKey);
    await execute("DROP TRIGGER refuse_artist_star");
    expect(refused.status).toBe("failed");
    expect((await callJson(app, "getStarred2", ownerKey)).starred2).toEqual({
      artist: [],
      album: [],
      song: [],
    });
  });

  test("sets and clears per-user ratings without exposing averageRating", async () => {
    expect((await callJson(app, `setRating?id=${ids.track}&rating=6`, ownerKey)).error?.code).toBe(
      0,
    );
    expect(
      (await callJson(app, `setRating?id=${ids.track}&rating=%20`, ownerKey)).error?.code,
    ).toBe(0);
    expect((await callJson(app, "setRating?id=unknown&rating=3", ownerKey)).error?.code).toBe(70);

    expect((await callJson(app, `setRating?id=${ids.track}&rating=5`, ownerKey)).status).toBe("ok");
    expect((await callJson(app, `setRating?id=${ids.album}&rating=4`, ownerKey)).status).toBe("ok");
    expect((await callJson(app, `setRating?id=${ids.otherAlbum}&rating=5`, ownerKey)).status).toBe(
      "ok",
    );
    expect((await callJson(app, `setRating?id=${ids.artist}&rating=3`, ownerKey)).status).toBe(
      "ok",
    );

    const song = (await callJson(app, `getSong?id=${ids.track}`, ownerKey)).song;
    expect(song?.userRating).toBe(5);
    expect(song?.averageRating).toBeUndefined();

    const highest = await callJson(app, "getAlbumList2?type=highest", ownerKey);
    expect(highest.albumList2?.album.map((item) => item.id)).toEqual([ids.otherAlbum, ids.album]);

    const memberHighest = await callJson(app, "getAlbumList2?type=highest", memberKey);
    expect(memberHighest.albumList2?.album).toEqual([]);
    expect(
      (await callJson(app, `getSong?id=${ids.track}`, memberKey)).song?.userRating,
    ).toBeUndefined();

    expect((await callJson(app, `setRating?id=${ids.track}&rating=0`, ownerKey)).status).toBe("ok");
    expect(
      (await callJson(app, `getSong?id=${ids.track}`, ownerKey)).song?.userRating,
    ).toBeUndefined();
  });

  test("tracks now playing per account and client without leaking across accounts", async () => {
    expect(
      (await callJson(app, `scrobble?id=${ids.track}&submission=false&c=Symfonium`, ownerKey))
        .status,
    ).toBe("ok");
    expect(
      (await callJson(app, `scrobble?id=${ids.otherTrack}&submission=false&c=Feishin`, memberKey))
        .status,
    ).toBe("ok");

    const ownerNow = await callJson(app, "getNowPlaying", ownerKey);
    expect(ownerNow.nowPlaying?.entry.map((entry) => entry.id)).toEqual([ids.track]);
    expect(ownerNow.nowPlaying?.entry[0]?.playerName).toBe("Symfonium");

    const memberNow = await callJson(app, "getNowPlaying", memberKey);
    expect(memberNow.nowPlaying?.entry.map((entry) => entry.id)).toEqual([ids.otherTrack]);
    expect(memberNow.nowPlaying?.entry[0]?.playerName).toBe("Feishin");

    const xml = await callXml(app, "getNowPlaying", ownerKey);
    expect(xml).toContain('playerName="Symfonium"');
  });

  test("expires now-playing entries after track duration plus 60s", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const service = yield* SubsonicNowPlaying;
        yield* service.record({
          userId: "u1",
          username: "owner",
          trackId: ids.track,
          durationMs: 120_000,
          clientName: "DSub",
        });
        const before = yield* service.listForUser("u1");
        yield* TestClock.adjust("181 seconds");
        const after = yield* service.listForUser("u1");
        return { before, after };
      }).pipe(Effect.provide(SubsonicNowPlaying.layer), Effect.provide(TestClock.layer())),
    );
    expect(result.before).toHaveLength(1);
    expect(result.after).toHaveLength(0);
  });

  test("saves, reads, and clears play queues by id and by index", async () => {
    expect((await callJson(app, "getPlayQueue", ownerKey)).playQueue).toBeUndefined();
    expect((await callJson(app, "getPlayQueueByIndex", ownerKey)).playQueueByIndex).toBeUndefined();

    expect(
      (
        await callJson(
          app,
          `savePlayQueue?id=${ids.track}&id=${ids.otherTrack}&current=${ids.otherTrack}&position=4200&c=Symfonium`,
          ownerKey,
        )
      ).status,
    ).toBe("ok");

    const queue = (await callJson(app, "getPlayQueue", ownerKey)).playQueue;
    expect(queue?.current).toBe(ids.otherTrack);
    expect(queue?.position).toBe(4200);
    expect(queue?.changedBy).toBe("Symfonium");
    expect(queue?.entry.map((entry) => entry.id)).toEqual([ids.track, ids.otherTrack]);

    const byIndex = (await callJson(app, "getPlayQueueByIndex", ownerKey)).playQueueByIndex;
    expect(byIndex?.currentIndex).toBe(1);
    expect(byIndex?.entry.map((entry) => entry.id)).toEqual([ids.track, ids.otherTrack]);

    expect((await callJson(app, "getPlayQueue", memberKey)).playQueue).toBeUndefined();

    expect(
      (await callJson(app, `savePlayQueueByIndex?id=${ids.track}&currentIndex=5`, ownerKey)).error
        ?.code,
    ).toBe(10);
    expect((await callJson(app, "savePlayQueueByIndex?currentIndex=0", ownerKey)).error?.code).toBe(
      10,
    );
    expect(
      (
        await callJson(
          app,
          `savePlayQueueByIndex?id=${ids.track}&id=${ids.track}&currentIndex=1&position=100`,
          ownerKey,
        )
      ).status,
    ).toBe("ok");
    const dupQueue = (await callJson(app, "getPlayQueueByIndex", ownerKey)).playQueueByIndex;
    expect(dupQueue?.currentIndex).toBe(1);
    expect(dupQueue?.entry).toHaveLength(2);

    const xml = await callXml(app, "getPlayQueueByIndex", ownerKey);
    expect(xml).toContain("<playQueueByIndex");

    expect((await callJson(app, "savePlayQueue", ownerKey)).status).toBe("ok");
    expect((await callJson(app, "getPlayQueue", ownerKey)).playQueue).toBeUndefined();
  });

  test("creates, updates, lists, and deletes bookmarks per account", async () => {
    expect((await callJson(app, `createBookmark?id=${ids.track}`, ownerKey)).error?.code).toBe(10);
    expect(
      (await callJson(app, `createBookmark?id=${ids.track}&position=15000&comment=Intro`, ownerKey))
        .status,
    ).toBe("ok");

    const listed = await callJson(app, "getBookmarks", ownerKey);
    expect(listed.bookmarks?.bookmark).toHaveLength(1);
    expect(listed.bookmarks?.bookmark[0]?.position).toBe(15000);
    expect(listed.bookmarks?.bookmark[0]?.comment).toBe("Intro");
    expect(listed.bookmarks?.bookmark[0]?.entry.id).toBe(ids.track);

    expect((await callJson(app, "getBookmarks", memberKey)).bookmarks?.bookmark).toEqual([]);

    const xml = await callXml(app, "getBookmarks", ownerKey);
    expect(xml).toContain('position="15000"');

    expect((await callJson(app, `deleteBookmark?id=${ids.track}`, ownerKey)).status).toBe("ok");
    expect((await callJson(app, `deleteBookmark?id=${ids.track}`, ownerKey)).error?.code).toBe(70);
  });

  test("hides unpinned rule tracks, re-pins excluded tracks and rejects edits atomically", async () => {
    const hybridId = await createRestPlaylist({
      app,
      session: app.owner,
      name: "Hybride atomique",
      mode: "hybrid",
      rule: "genre:rap-francais",
    });
    const entries = async () =>
      (await callJson(app, `getPlaylist?id=${hybridId}`, ownerKey)).playlist?.entry?.map(
        (entry) => entry.id,
      );
    const update = (query: string) =>
      callJson(app, `updatePlaylist?playlistId=${hybridId}&${query}`, ownerKey);

    expect((await update(`songIdToAdd=${ids.otherTrack}`)).status).toBe("ok");
    expect(await entries()).toEqual([ids.otherTrack]);

    expect((await update("songIndexToRemove=0")).status).toBe("ok");
    expect(await entries()).toEqual([]);

    expect((await update(`songIdToAdd=${ids.otherTrack}`)).status).toBe("ok");
    expect(await entries()).toEqual([ids.otherTrack]);

    const rejected = await update("name=Renomm%C3%A9e&songIdToAdd=missing-track");
    expect(rejected.status).toBe("failed");
    expect(rejected.error?.code).toBe(70);
    const after = (await callJson(app, `getPlaylist?id=${hybridId}`, ownerKey)).playlist;
    expect(after?.name).toBe("Hybride atomique");
    expect(after?.entry?.map((entry) => entry.id)).toEqual([ids.otherTrack]);
  });

  test("edits hybrid playlists while auto playlists stay read-only", async () => {
    const hybridId = await createRestPlaylist({
      app,
      session: app.owner,
      name: "Hybride",
      mode: "hybrid",
      rule: "genre:rap-francais",
    });
    const autoId = await createRestPlaylist({
      app,
      session: app.owner,
      name: "Auto",
      mode: "auto",
      rule: "genre:rap-francais",
    });

    const hybridInitial = (await callJson(app, `getPlaylist?id=${hybridId}`, ownerKey)).playlist;
    expect(hybridInitial?.readonly).toBe(false);
    expect(hybridInitial?.entry?.map((entry) => entry.id)).toEqual([ids.otherTrack]);

    const autoInitial = (await callJson(app, `getPlaylist?id=${autoId}`, ownerKey)).playlist;
    expect(autoInitial?.readonly).toBe(true);
    expect(autoInitial?.entry?.map((entry) => entry.id)).toEqual([ids.otherTrack]);

    const listed = await callJson(app, "getPlaylists", ownerKey);
    expect(listed.playlists?.playlist.find((item) => item.id === hybridId)?.readonly).toBe(false);
    expect(listed.playlists?.playlist.find((item) => item.id === autoId)?.readonly).toBe(true);

    expect(
      (
        await callJson(
          app,
          `updatePlaylist?playlistId=${hybridId}&name=${encodeURIComponent("Hybride 2")}&comment=${encodeURIComponent("Pins et exclusions")}&songIdToAdd=${ids.track}`,
          ownerKey,
        )
      ).status,
    ).toBe("ok");
    const afterAdd = (await callJson(app, `getPlaylist?id=${hybridId}`, ownerKey)).playlist;
    expect(afterAdd?.name).toBe("Hybride 2");
    expect(afterAdd?.comment).toBe("Pins et exclusions");
    expect(afterAdd?.readonly).toBe(false);
    expect(afterAdd?.entry?.map((entry) => entry.id)).toEqual([ids.track, ids.otherTrack]);

    expect(
      (await callJson(app, `updatePlaylist?playlistId=${hybridId}&songIndexToRemove=0`, ownerKey))
        .status,
    ).toBe("ok");
    const afterUnpin = (await callJson(app, `getPlaylist?id=${hybridId}`, ownerKey)).playlist;
    expect(afterUnpin?.entry?.map((entry) => entry.id)).toEqual([ids.otherTrack]);

    expect(
      (
        await callJson(
          app,
          `updatePlaylist?playlistId=${hybridId}&songIdToAdd=${ids.track}`,
          ownerKey,
        )
      ).status,
    ).toBe("ok");
    expect(
      (await callJson(app, `updatePlaylist?playlistId=${hybridId}&songIndexToRemove=1`, ownerKey))
        .status,
    ).toBe("ok");
    const afterExclude = (await callJson(app, `getPlaylist?id=${hybridId}`, ownerKey)).playlist;
    expect(afterExclude?.entry?.map((entry) => entry.id)).toEqual([ids.track]);

    const autoUpdate = await callJson(
      app,
      `updatePlaylist?playlistId=${autoId}&name=Refus%C3%A9&songIdToAdd=${ids.track}`,
      ownerKey,
    );
    expect(autoUpdate.status).toBe("failed");
    expect(autoUpdate.error?.code).toBe(50);
    const autoAfter = (await callJson(app, `getPlaylist?id=${autoId}`, ownerKey)).playlist;
    expect(autoAfter?.name).toBe("Auto");
    expect(autoAfter?.entry?.map((entry) => entry.id)).toEqual([ids.otherTrack]);

    const replaceHybrid = await callJson(
      app,
      `createPlaylist?playlistId=${hybridId}&songId=${ids.secondTrack}`,
      ownerKey,
    );
    expect(replaceHybrid.status).toBe("failed");
    expect(replaceHybrid.error?.code).toBe(50);
  });
});
