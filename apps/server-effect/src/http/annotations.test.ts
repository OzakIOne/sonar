import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  createSubsonicTestApp,
  ids,
  rotateSubsonicPassword,
  type Session,
  type SubsonicTestApp,
} from "./test/subsonic-kit.ts";
import { asRecord, asStrictRecordArray, jsonRequest, readJsonObject } from "./test-helpers.ts";

const targets = [
  { targetType: "track", targetId: ids.track },
  { targetType: "album", targetId: ids.album },
  { targetType: "artist", targetId: ids.artist },
] as const;

describe("annotations", () => {
  let app: SubsonicTestApp;

  beforeEach(async () => {
    app = await createSubsonicTestApp();
  });

  afterEach(async () => {
    await app.dispose();
  });

  const pathOf = (target: { readonly targetType: string; readonly targetId: string }) =>
    `/api/v1/annotations/${target.targetType}/${target.targetId}`;

  const read = async (target: (typeof targets)[number], session: Session = app.owner) => {
    const response = await app.handle(
      jsonRequest("GET", pathOf(target), { cookie: session.cookie }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    return readJsonObject(response);
  };

  const change = (input: {
    readonly path: string;
    readonly body: unknown;
    readonly session?: Session;
  }) =>
    app.handle(
      jsonRequest("PATCH", input.path, { ...(input.session ?? app.owner), body: input.body }),
    );

  const listed = async (path: string, session: Session = app.owner) => {
    const response = await app.handle(jsonRequest("GET", path, { cookie: session.cookie }));
    expect(response.status).toBe(200);
    const body = await readJsonObject(response);
    return {
      total: body["total"],
      ids: asStrictRecordArray(body["items"]).map((item) => item["id"]),
    };
  };

  const queried = async (query: string, session: Session = app.owner) => {
    const response = await app.handle(
      jsonRequest("POST", "/api/v1/query", { ...session, body: { query } }),
    );
    const body = await readJsonObject(response);
    return {
      status: response.status,
      code: body["code"],
      sort: body["sort"],
      ids: asStrictRecordArray(body["items"]).map((item) => item["id"]),
    };
  };

  test.each(targets)("keeps favorite and rating of a $targetType apart", async (target) => {
    const path = pathOf(target);
    expect(await read(target)).toEqual({ ...target, favorite: false, rating: null });

    const rated = await change({ path, body: { rating: 4 } });
    expect(rated.status).toBe(200);
    expect(await readJsonObject(rated)).toEqual({ ...target, favorite: false, rating: 4 });

    await change({ path, body: { favorite: true } });
    expect(await read(target)).toEqual({ ...target, favorite: true, rating: 4 });
    expect(await read(target, app.member)).toEqual({ ...target, favorite: false, rating: null });

    await change({ path, body: { favorite: false, rating: 2 } });
    expect(await read(target)).toEqual({ ...target, favorite: false, rating: 2 });

    await change({ path, body: { rating: null } });
    expect(await read(target)).toEqual({ ...target, favorite: false, rating: null });
  });

  test("shares its values with Subsonic clients and the track favorite route", async () => {
    const key = await rotateSubsonicPassword(app, app.owner);
    const subsonic = async (path: string) => {
      const response = await app.handle(
        new Request(`http://localhost/rest/${path}&f=json&apiKey=${key}`),
      );
      return asRecord((await readJsonObject(response))["subsonic-response"]);
    };
    await subsonic(`setRating?id=${ids.album}&rating=5`);
    await subsonic(`star?albumId=${ids.album}`);
    expect(await read(targets[1])).toMatchObject({ favorite: true, rating: 5 });

    await change({ path: pathOf(targets[1]), body: { favorite: false, rating: 3 } });
    const album = asRecord((await subsonic(`getAlbum?id=${ids.album}`))["album"]);
    expect(album["userRating"]).toBe(3);
    expect(album["starred"]).toBeUndefined();

    await app.handle(jsonRequest("PUT", `/api/v1/tracks/${ids.track}/favorite`, app.owner));
    expect(await read(targets[0])).toMatchObject({ favorite: true, rating: null });
  });

  test("refuses anonymous calls, missing CSRF tokens, unknown items and invalid bodies", async () => {
    const path = pathOf(targets[1]);
    expect((await app.handle(jsonRequest("GET", path))).status).toBe(401);
    expect((await app.handle(jsonRequest("PATCH", path, { body: { rating: 3 } }))).status).toBe(
      401,
    );
    expect(
      (
        await app.handle(
          jsonRequest("PATCH", path, { cookie: app.owner.cookie, body: { rating: 3 } }),
        )
      ).status,
    ).toBe(403);

    for (const unknown of [
      pathOf({ targetType: "album", targetId: ids.artist }),
      pathOf({ targetType: "playlist", targetId: ids.album }),
    ]) {
      const response = await change({ path: unknown, body: { rating: 3 } });
      expect(response.status).toBe(404);
      expect((await readJsonObject(response))["code"]).toBe("not_found");
      expect(
        (await app.handle(jsonRequest("GET", unknown, { cookie: app.owner.cookie }))).status,
      ).toBe(404);
    }

    for (const body of [
      undefined,
      {},
      { rating: 0 },
      { rating: 6 },
      { rating: 2.5 },
      { rating: "4" },
      { favorite: null },
      { favorite: true, note: 4 },
    ]) {
      const response = await change({ path, body });
      expect(response.status).toBe(422);
      expect((await readJsonObject(response))["code"]).toBe("invalid_body");
    }
    expect(await read(targets[1])).toMatchObject({ favorite: false, rating: null });
  });

  test("filters albums and artists on the account's favorites", async () => {
    await change({ path: pathOf(targets[1]), body: { favorite: true } });
    await change({ path: pathOf(targets[2]), body: { favorite: true } });

    for (const [collection, id] of [
      ["albums", ids.album],
      ["artists", ids.artist],
    ]) {
      const path = `/api/v1/${collection}`;
      expect(await listed(`${path}?favorite=true`)).toEqual({ total: 1, ids: [id] });
      expect((await listed(`${path}?favorite=true`, app.member)).total).toBe(0);
      expect((await listed(`${path}?favorite=false`)).total).toBe(2);
      const invalid = await app.handle(
        jsonRequest("GET", `${path}?favorite=yes`, { cookie: app.owner.cookie }),
      );
      expect(invalid.status).toBe(422);
    }
    expect((await listed("/api/v1/albums?favorite=true&q=Nuit&sort=-durationMs")).total).toBe(1);
    expect((await listed("/api/v1/albums?favorite=true&q=gouttes")).total).toBe(0);
    expect((await listed("/api/v1/artists?favorite=true&q=QB9&sort=-trackCount")).total).toBe(1);
  });

  test("queries tracks by the account's rating", async () => {
    const rate = (targetId: string, rating: number) =>
      change({ path: pathOf({ targetType: "track", targetId }), body: { rating } });
    await rate(ids.track, 5);
    await rate(ids.secondTrack, 3);

    expect((await queried("rating>=4")).ids).toEqual([ids.track]);
    expect((await queried("rating:3")).ids).toEqual([ids.secondTrack]);
    expect((await queried("rating=3")).ids).toEqual([ids.secondTrack]);
    expect((await queried("rating:3..5 sort:rating-")).ids).toEqual([ids.track, ids.secondTrack]);
    expect((await queried("-rating>=1")).ids).toEqual([ids.otherTrack]);
    expect((await queried("rating>=1", app.member)).ids).toEqual([]);

    const sorted = await queried("title:a OR -title:a sort:-rating");
    expect(sorted.sort).toBe("-rating");
    expect(sorted.ids).toEqual([ids.track, ids.secondTrack, ids.otherTrack]);
    expect((await queried("title:a OR -title:a sort:rating")).ids).toEqual([
      ids.secondTrack,
      ids.track,
      ids.otherTrack,
    ]);

    for (const query of ["rating>=6", "rating:0", "rating:abc", "rating:2..x", "rating:2.5"]) {
      expect(await queried(query)).toMatchObject({ status: 422, code: "invalid_query" });
    }
  });

  test("never proposes a track rated 1 or 2 as similar", async () => {
    const similar = async (session: Session) =>
      (await listed(`/api/v1/tracks/${ids.track}/similar`, session)).ids;
    const path = pathOf({ targetType: "track", targetId: ids.secondTrack });
    expect(await similar(app.owner)).toEqual([ids.secondTrack]);
    await change({ path, body: { rating: 2 } });
    expect(await similar(app.owner)).toEqual([]);
    expect(await similar(app.member)).toEqual([ids.secondTrack]);
    await change({ path, body: { rating: 3 } });
    expect(await similar(app.owner)).toEqual([ids.secondTrack]);
  });
});
