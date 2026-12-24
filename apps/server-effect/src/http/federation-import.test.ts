import { rm } from "node:fs/promises";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { asRecord, jsonRequest as request, readJsonObject as readJson } from "./test-helpers.ts";
import {
  PEER_TOKEN,
  createTestApp,
  dbTracks,
  makeTrack,
  runDb,
  startFakePeer,
  waitForPeer,
  waitUntil,
  type FakePeer,
  type TestApp,
} from "./test/federation-kit.ts";

const FIRST = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1";
const SECOND = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa2";

describe("federation catalog import", () => {
  let app: TestApp;
  let peer: FakePeer;

  beforeEach(async () => {
    app = await createTestApp();
    peer = await startFakePeer();
  });

  afterEach(async () => {
    await peer.stop();
    await app.dispose();
    await rm(app.root, { recursive: true, force: true });
  });

  const mutate = () => ({ cookie: app.cookie, csrf: app.csrf });

  const link = async (tracks: number) => {
    const added = await app.handle(
      request("POST", "/api/v1/federation/peers", {
        ...mutate(),
        body: { name: "PC", url: peer.url(), token: PEER_TOKEN },
      }),
    );
    expect(added.status).toBe(201);
    const peerId = String((await readJson(added))["id"]);
    await waitForPeer(
      app,
      peerId,
      (item) => item["status"] === "online" && item["tracks"] === tracks,
      "peer import",
    );
    return peerId;
  };

  const syncRequest = (peerId: string) =>
    request("POST", `/api/v1/federation/peers/${peerId}/sync`, mutate());

  const sync = async (peerId: string) => readJson(await app.handle(syncRequest(peerId)));

  const creditsByTitle = () =>
    runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{ title: string; artist: string; album: string | null }>`
          SELECT t.title, a.name AS artist, al.title AS album
          FROM tracks t
          JOIN track_artists ta ON ta.track_id = t.id
          JOIN artists a ON a.id = ta.artist_id
          LEFT JOIN albums al ON al.id = t.album_id
          ORDER BY t.title, ta.position`;
      }),
    );

  test("keeps an interrupted import hidden, then finishes it with the same tracks", async () => {
    peer.state.tracks = Array.from({ length: 300 }, (_, index) =>
      makeTrack(`aaaaaaaa-aaaa-7aaa-8aaa-${String(index).padStart(12, "0")}`, {
        title: index === 299 ? "Blocked" : `Track ${index}`,
      }),
    );
    await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          CREATE TRIGGER block_import BEFORE INSERT ON tracks WHEN new.title = 'Blocked'
          BEGIN SELECT RAISE(ABORT, 'blocked'); END`;
      }),
    );
    const added = await app.handle(
      request("POST", "/api/v1/federation/peers", {
        ...mutate(),
        body: { name: "PC", url: peer.url(), token: PEER_TOKEN },
      }),
    );
    const peerId = String((await readJson(added))["id"]);
    expect((await app.handle(syncRequest(peerId))).status).toBe(500);

    const partial = await dbTracks(app.filename);
    expect(partial).toHaveLength(250);
    expect(partial.every((track) => track.missing === 1)).toBe(true);
    const federation = await readJson(
      await app.handle(request("GET", "/api/v1/federation", { cookie: app.cookie })),
    );
    expect(federation["peers"]).toMatchObject([{ status: "pending", tracks: 0 }]);

    await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DROP TRIGGER block_import`;
      }),
    );
    expect(await sync(peerId)).toMatchObject({ status: "online", tracks: 300 });
    const complete = await dbTracks(app.filename);
    expect(complete).toHaveLength(300);
    expect(complete.every((track) => track.missing === 0)).toBe(true);
    const completeIds = new Set(complete.map((track) => track.id));
    expect(partial.every((track) => completeIds.has(track.id))).toBe(true);
  });

  test("removes a peer at once while its import is stuck", async () => {
    peer.state.tracks = [makeTrack(FIRST)];
    peer.state.importFailure = "silent";
    const added = await app.handle(
      request("POST", "/api/v1/federation/peers", {
        ...mutate(),
        body: { name: "PC", url: peer.url(), token: PEER_TOKEN },
      }),
    );
    const peerId = String((await readJson(added))["id"]);
    await waitUntil(
      async () => peer.requests.some((item) => item.query.includes("limit=500")),
      "stuck import",
    );
    const queuedSync = app.handle(syncRequest(peerId));
    const removed = await app.handle(
      request("DELETE", `/api/v1/federation/peers/${peerId}`, mutate()),
    );
    expect(removed.status).toBe(204);
    expect((await queuedSync).status).toBe(404);

    peer.state.importFailure = null;
    expect(await link(1)).toBe(peerId);
  });

  test("rewrites only the tracks that changed on the peer", async () => {
    peer.state.tracks = [
      makeTrack(FIRST, { title: "Same" }),
      makeTrack(SECOND, { title: "Before" }),
    ];
    const peerId = await link(2);
    const ids = new Map((await dbTracks(app.filename)).map((track) => [track.path, track.id]));
    await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE tracks SET disc_no = 9`;
      }),
    );

    peer.state.tracks = [
      makeTrack(FIRST, { title: "Same" }),
      makeTrack(SECOND, { title: "After", artists: ["New Artist"] }),
    ];
    peer.state.revision = "rev-2";
    expect(await sync(peerId)).toMatchObject({ status: "online", tracks: 2 });

    const discs = await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{ title: string; disc_no: number }>`
          SELECT title, disc_no FROM tracks ORDER BY title`;
      }),
    );
    expect(discs).toEqual([
      { title: "After", disc_no: 1 },
      { title: "Same", disc_no: 9 },
    ]);
    expect(new Map((await dbTracks(app.filename)).map((track) => [track.path, track.id]))).toEqual(
      ids,
    );
    expect(
      (await creditsByTitle()).filter((row) => row.title === "After").map((row) => row.artist),
    ).toEqual(["New Artist"]);
  });

  test("hides a track the peer stops listing and shows it again when it returns", async () => {
    peer.state.tracks = [makeTrack(FIRST), makeTrack(SECOND)];
    const peerId = await link(2);
    peer.state.tracks = [makeTrack(FIRST)];
    peer.state.revision = "rev-2";
    expect(await sync(peerId)).toMatchObject({ tracks: 1 });
    expect(
      (await dbTracks(app.filename))
        .filter((track) => track.missing === 0)
        .map((track) => track.title),
    ).toEqual([`Title ${FIRST}`]);
    peer.state.tracks = [makeTrack(FIRST), makeTrack(SECOND)];
    peer.state.revision = "rev-3";
    expect(await sync(peerId)).toMatchObject({ tracks: 2 });
    expect((await dbTracks(app.filename)).map((track) => track.missing)).toEqual([0, 0]);
  });

  test("reads a newer peer that sends fields this server does not know", async () => {
    peer.state.tracks = [Object.assign(makeTrack(FIRST), { mood: "calm" })];
    await link(1);
    expect(await dbTracks(app.filename)).toHaveLength(1);
  });

  test("credits an unknown artist and album when the peer has no name for them", async () => {
    peer.state.tracks = [
      makeTrack(FIRST, {
        title: "Nameless",
        artists: [" "],
        album: { title: "", artist: "", coverId: null },
      }),
    ];
    await link(1);
    expect(await creditsByTitle()).toEqual([
      { title: "Nameless", artist: "Unknown Artist", album: "Unknown Album" },
    ]);
  });

  test("refuses an oversized cursor and an empty page that announces another one", async () => {
    peer.state.tracks = [makeTrack(FIRST, { title: "Stable" })];
    const peerId = await link(1);
    const catalogReads = () =>
      peer.requests.filter((item) => item.query.includes("limit=500")).length;

    peer.state.tracks = [makeTrack(FIRST, { title: "Changed" })];
    peer.state.revision = "rev-2";
    peer.state.forcedCursor = "x".repeat(65);
    const beforeOversized = catalogReads();
    await sync(peerId);
    expect(catalogReads() - beforeOversized).toBe(1);

    peer.state.tracks = [];
    peer.state.forcedCursor = SECOND;
    const beforeEmpty = catalogReads();
    await sync(peerId);
    expect(catalogReads() - beforeEmpty).toBe(1);
    expect((await dbTracks(app.filename)).map((track) => track.title)).toEqual(["Stable"]);
  });

  test("records the use of an access at most once a minute", async () => {
    const created = await readJson(
      await app.handle(
        request("POST", "/api/v1/federation/grants", { ...mutate(), body: { name: "MacBook" } }),
      ),
    );
    const id = String(asRecord(created["grant"])["id"]);
    const readCatalog = async () => {
      const response = await app.handle(
        new Request("http://localhost/api/v1/federation/catalog?limit=0", {
          headers: { authorization: `Bearer ${String(created["token"])}` },
        }),
      );
      expect(response.status).toBe(200);
    };
    const lastUsed = (value?: string) =>
      runDb(
        app.filename,
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          if (value !== undefined) {
            yield* sql`UPDATE federation_grants SET last_used_at = ${value} WHERE id = ${id}`;
          }
          const rows = yield* sql<{ last_used_at: string | null }>`
            SELECT last_used_at FROM federation_grants WHERE id = ${id}`;
          return rows[0]?.last_used_at ?? null;
        }),
      );

    await readCatalog();
    expect(await lastUsed()).not.toBeNull();
    const recent = await lastUsed(new Date(Date.now() - 30_000).toISOString());
    await readCatalog();
    expect(await lastUsed()).toBe(recent);
    const old = await lastUsed(new Date(Date.now() - 120_000).toISOString());
    await readCatalog();
    expect(await lastUsed()).not.toBe(old);
  });
});
