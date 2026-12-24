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

  const sync = async (peerId: string) =>
    readJson(
      await app.handle(request("POST", `/api/v1/federation/peers/${peerId}/sync`, mutate())),
    );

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
