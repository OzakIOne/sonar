import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { decryptSecret } from "../scrobble/crypto.ts";
import {
  asRecord,
  asRecordArray,
  csrfOf,
  jsonRequest as request,
  readJsonObject as readJson,
  sessionCookie,
} from "./test-helpers.ts";
import {
  COVER_ID,
  PEER_SERVER_ID,
  PEER_TOKEN,
  PNG_BYTES,
  SECRET,
  createTestApp,
  dbTracks,
  makeAudioFile,
  makeTrack,
  runDb,
  runScan,
  startFakePeer,
  waitForPeer,
  type FakePeer,
  type TestApp,
} from "./test/federation-kit.ts";

describe("federation peers HTTP API", () => {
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

  const auth = () => ({ cookie: app.cookie });
  const mutate = () => ({ cookie: app.cookie, csrf: app.csrf });

  const addPeer = (
    input: {
      readonly name?: string;
      readonly url?: string;
      readonly token?: string;
    } = {},
  ) =>
    app.handle(
      request("POST", "/api/v1/federation/peers", {
        ...mutate(),
        body: {
          name: input.name ?? "PC",
          url: input.url ?? peer.url(),
          token: input.token ?? PEER_TOKEN,
        },
      }),
    );

  const syncPeer = (peerId: string) =>
    app.handle(request("POST", `/api/v1/federation/peers/${peerId}/sync`, mutate()));

  test("adds a peer, imports paginated tracks with artists, album and cover, and hides the token", async () => {
    peer.state.pageSize = 1;
    peer.state.tracks = [
      makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1", {
        title: "First Remote",
        artists: ["Main Artist", "Featured Guest"],
        album: { title: "Remote Album", artist: "Main Artist", coverId: COVER_ID },
        contentHash: "hash-one",
      }),
      makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa2", {
        title: "Second Remote",
        album: { title: "Remote Album", artist: "Main Artist", coverId: COVER_ID },
        trackNo: 2,
        contentHash: "hash-two",
      }),
    ];
    peer.state.coverId = COVER_ID;

    const added = await addPeer();
    expect(added.status).toBe(201);
    const addedBody = await readJson(added);
    expect(addedBody).toMatchObject({
      name: "PC",
      url: peer.url(),
      status: "pending",
      tracks: 0,
      duplicates: 0,
      lastSeenAt: null,
    });
    expect(JSON.stringify(addedBody)).not.toContain(PEER_TOKEN);
    const peerId = String(addedBody["id"]);
    expect(typeof addedBody["id"]).toBe("string");

    const online = await waitForPeer(
      app,
      peerId,
      (item) => item["status"] === "online" && item["tracks"] === 2,
      "peer import",
    );
    expect(online["duplicates"]).toBe(0);
    expect(online["lastSeenAt"]).not.toBeNull();
    expect(JSON.stringify(online)).not.toContain(PEER_TOKEN);
    const synced = await syncPeer(peerId);
    expect(synced.status).toBe(200);

    const state = await app.handle(request("GET", "/api/v1/federation", auth()));
    expect(state.status).toBe(200);
    const stateBody = await readJson(state);
    expect(JSON.stringify(stateBody)).not.toContain(PEER_TOKEN);
    expect(Array.isArray(stateBody["grants"])).toBe(true);
    expect(asRecordArray(stateBody["peers"])).toHaveLength(1);
    expect(typeof stateBody["serverId"]).toBe("string");

    const stored = await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql<{ token_enc: string | null }>`
          SELECT token_enc FROM federation_peers WHERE id = ${peerId}`;
        return rows[0]?.token_enc ?? null;
      }),
    );
    expect(stored).not.toBeNull();
    expect(stored).not.toBe(PEER_TOKEN);
    expect(stored === null ? null : decryptSecret(SECRET, stored)).toBe(PEER_TOKEN);

    const tracks = await dbTracks(app.filename);
    expect(tracks).toHaveLength(2);
    expect(tracks.map((track) => track.title).toSorted()).toEqual(
      ["First Remote", "Second Remote"].toSorted(),
    );
    for (const [title, remoteId] of [
      ["First Remote", "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1"],
      ["Second Remote", "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa2"],
    ] as const) {
      const track = tracks.find((item) => item.title === title);
      if (track === undefined) throw new Error("missing track");
      expect(track.path).toBe(`sonar-peer://${peerId}/${remoteId}`);
      expect(track.source_path).toBeNull();
      expect(track.isrc).toBeNull();
      expect(track.mbid).toBeNull();
      expect(track.missing).toBe(0);
    }

    const related = await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const artists = yield* sql<{ name: string }>`SELECT name FROM artists ORDER BY name`;
        const albums = yield* sql<{ title: string; cover_id: string | null }>`
          SELECT title, cover_id FROM albums`;
        const trackArtists = yield* sql<{ name: string }>`
          SELECT a.name FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
          WHERE ta.track_id = ${tracks.find((item) => item.title === "First Remote")?.id ?? ""}
          ORDER BY ta.position`;
        const albumArtists = yield* sql<{ name: string }>`
          SELECT a.name FROM album_artists aa JOIN artists a ON a.id = aa.artist_id`;
        return { artists, albums, trackArtists, albumArtists };
      }),
    );
    expect(related.artists.map((item) => item.name)).toContain("Main Artist");
    expect(related.artists.map((item) => item.name)).toContain("Featured Guest");
    expect(related.trackArtists.map((item) => item.name)).toEqual([
      "Main Artist",
      "Featured Guest",
    ]);
    expect(related.albumArtists.map((item) => item.name)).toEqual(["Main Artist"]);
    expect(related.albums).toHaveLength(1);
    expect(related.albums[0]?.title).toBe("Remote Album");
    expect(related.albums[0]?.cover_id).not.toBeNull();

    const cover = await app.handle(
      request("GET", `/api/v1/cover/album/${String(related.albums[0]?.cover_id)}`, auth()),
    );
    expect(cover.status).toBe(200);
    expect(cover.headers.get("content-type")).toContain("image/png");

    const catalogRequests = peer.requests.filter(
      (item) => item.path === "/api/v1/federation/catalog",
    );
    expect(catalogRequests.length).toBeGreaterThanOrEqual(4);
    for (const item of [
      ...catalogRequests,
      ...peer.requests.filter((entry) => entry.path.includes("/covers/")),
    ]) {
      expect(item.authorization).toBe(`Bearer ${PEER_TOKEN}`);
    }
  });

  test("links a server once when two requests add it together", async () => {
    const added = await Promise.all([addPeer(), addPeer()]);
    expect(added.map((response) => response.status).toSorted((a, b) => a - b)).toEqual([201, 409]);
    const linked = added.find((response) => response.status === 201);
    if (linked === undefined) throw new Error("no server was linked");
    const peerId = String((await readJson(linked))["id"]);

    const removed = await app.handle(
      request("DELETE", `/api/v1/federation/peers/${peerId}`, mutate()),
    );
    expect(removed.status).toBeLessThan(300);

    const again = await Promise.all([addPeer(), addPeer()]);
    expect(again.map((response) => response.status).toSorted((a, b) => a - b)).toEqual([201, 409]);
    const refused = again.find((response) => response.status === 409);
    if (refused === undefined) throw new Error("both requests linked the server");
    expect(await readJson(refused)).toMatchObject({ code: "peer_exists" });
  });

  test("enforces owner-only access, csrf, validation and peer errors", async () => {
    const created = await app.handle(
      request("POST", "/api/v1/users", {
        ...mutate(),
        body: { username: "member", password: "member password" },
      }),
    );
    expect(created.status).toBe(201);
    const login = await app.handle(
      request("POST", "/api/v1/auth/login", {
        body: { username: "member", password: "member password" },
      }),
    );
    const memberCookie = sessionCookie(login);
    const memberCsrf = csrfOf(await readJson(login));

    const anonymous = await app.handle(request("GET", "/api/v1/federation"));
    expect(anonymous.status).toBe(401);

    const memberGet = await app.handle(
      request("GET", "/api/v1/federation", { cookie: memberCookie }),
    );
    expect(memberGet.status).toBe(403);
    expect(await readJson(memberGet)).toMatchObject({ code: "forbidden" });

    const memberMutation = await app.handle(
      request("POST", "/api/v1/federation/peers", {
        cookie: memberCookie,
        csrf: memberCsrf,
        body: { name: "PC", url: peer.url(), token: PEER_TOKEN },
      }),
    );
    expect(memberMutation.status).toBe(403);

    const missingCsrf = await app.handle(
      request("POST", "/api/v1/federation/peers", {
        cookie: app.cookie,
        body: { name: "PC", url: peer.url(), token: PEER_TOKEN },
      }),
    );
    expect(missingCsrf.status).toBe(403);
    expect(await readJson(missingCsrf)).toMatchObject({ code: "csrf_missing" });

    const invalidUrl = await addPeer({ url: "http://8.8.8.8" });
    expect(invalidUrl.status).toBe(422);
    expect(await readJson(invalidUrl)).toMatchObject({ code: "invalid_peer_url" });

    const publicHttps = await addPeer({ url: "https://example.invalid" });
    expect(publicHttps.status).toBe(422);
    expect(await readJson(publicHttps)).toMatchObject({ code: "peer_unreachable" });

    const selfState = await app.handle(request("GET", "/api/v1/federation", auth()));
    const selfId = String((await readJson(selfState))["serverId"]);
    peer.state.serverId = selfId;
    const selfAdd = await addPeer();
    expect(selfAdd.status).toBe(409);
    expect(await readJson(selfAdd)).toMatchObject({ code: "peer_is_self" });

    peer.state.serverId = PEER_SERVER_ID;
    peer.state.mode = "unauthorized";
    const unauthorized = await addPeer();
    expect(unauthorized.status).toBe(422);
    expect(await readJson(unauthorized)).toMatchObject({ code: "peer_unauthorized" });

    peer.state.mode = "ok";
    peer.state.tracks = [makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1")];
    const first = await addPeer();
    expect(first.status).toBe(201);
    const firstId = String((await readJson(first))["id"]);
    await waitForPeer(app, firstId, (item) => item["status"] === "online", "first peer import");

    const duplicate = await addPeer();
    expect(duplicate.status).toBe(409);
    expect(await readJson(duplicate)).toMatchObject({ code: "peer_exists" });

    const missingPeer = await syncPeer("00000000-0000-7000-8000-000000000000");
    expect(missingPeer.status).toBe(404);
    expect(await readJson(missingPeer)).toMatchObject({ code: "not_found" });

    await peer.stop();
    const unreachable = await addPeer({ name: "Offline" });
    expect(unreachable.status).toBe(422);
    expect(await readJson(unreachable)).toMatchObject({ code: "peer_unreachable" });
  });

  test("refuses redirects without following them", async () => {
    peer.state.mode = "redirect";
    const response = await addPeer();
    expect(response.status).toBe(422);
    expect(await readJson(response)).toMatchObject({ code: "peer_unreachable" });
    expect(peer.redirectHits()).toBe(0);
    expect(peer.requests.some((item) => item.path === "/redirected")).toBe(false);
  });

  test("an invalid or oversized page writes nothing, and revision changes mid-read write nothing", async () => {
    const first = makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1", { title: "Stable One" });
    const second = makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa2", { title: "Second" });
    const third = makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa3", { title: "Third" });
    peer.state.tracks = [first];
    const added = await addPeer();
    const peerId = String((await readJson(added))["id"]);
    await waitForPeer(app, peerId, (item) => item["status"] === "online", "initial import");
    const initial = await dbTracks(app.filename);
    expect(initial).toHaveLength(1);
    const stableId = initial[0]?.id;
    if (stableId === undefined) throw new Error("missing stable id");

    peer.state.tracks = [first, second];
    peer.state.revision = "rev-2";
    peer.state.importFailure = "invalid";
    const invalid = await syncPeer(peerId);
    expect(invalid.status).toBe(200);
    expect((await dbTracks(app.filename)).map((track) => track.title)).toEqual(["Stable One"]);

    peer.state.importFailure = "oversize";
    const oversize = await syncPeer(peerId);
    expect(oversize.status).toBe(200);
    const afterOversize = await dbTracks(app.filename);
    expect(afterOversize.map((track) => track.title)).toEqual(["Stable One"]);
    expect(afterOversize[0]?.id).toBe(stableId);

    peer.state.importFailure = null;
    peer.state.tracks = [first, second, third];
    peer.state.revision = "rev-3";
    peer.state.pageSize = 1;
    peer.state.reviseOnCursor = "rev-4";
    const changed = await syncPeer(peerId);
    expect(changed.status).toBe(200);
    const afterChanged = await dbTracks(app.filename);
    expect(afterChanged.map((track) => track.title)).toEqual(["Stable One"]);
    expect(afterChanged[0]?.id).toBe(stableId);

    peer.state.reviseOnCursor = null;
    const fixed = await syncPeer(peerId);
    expect(fixed.status).toBe(200);
    const afterFixed = await dbTracks(app.filename);
    expect(afterFixed.map((track) => track.title).toSorted()).toEqual(
      ["Stable One", "Second", "Third"].toSorted(),
    );
    expect(afterFixed.find((track) => track.title === "Stable One")?.id).toBe(stableId);

    peer.state.tracks = [second, third];
    peer.state.revision = "rev-5";
    const unlisted = await syncPeer(peerId);
    expect(unlisted.status).toBe(200);
    const rows = await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const listed = yield* sql<{ listed: number }>`
          SELECT listed FROM federation_tracks WHERE track_id = ${stableId}`;
        const track = yield* sql<{ missing: number }>`
          SELECT missing FROM tracks WHERE id = ${stableId}`;
        return { listed: listed[0]?.listed ?? -1, missing: track[0]?.missing ?? -1 };
      }),
    );
    expect(rows).toEqual({ listed: 0, missing: 1 });
    const afterUnlisted = await dbTracks(app.filename);
    expect(afterUnlisted.some((track) => track.id === stableId)).toBe(true);
    const listedCount = (await waitForPeer(app, peerId, () => true, "peer after unlist"))["tracks"];
    expect(listedCount).toBe(2);
  });

  test("hides duplicate hashes until the local copy goes missing, and a local scan leaves imported tracks alone", async () => {
    await mkdir(app.inboxDir, { recursive: true });
    const localFile = join(app.inboxDir, "local.flac");
    await makeAudioFile(localFile, "Local Song");
    await runScan(app);
    const localTrack = (await dbTracks(app.filename)).find((track) => track.title === "Local Song");
    if (localTrack === undefined) throw new Error("local track not scanned");
    const localHash = localTrack.content_hash;
    if (localHash === null) throw new Error("local track has no hash");

    peer.state.tracks = [
      makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1", {
        title: "Remote Duplicate",
        contentHash: localHash,
      }),
      makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa2", {
        title: "Remote Unique",
        contentHash: "unique-hash",
      }),
    ];
    const added = await addPeer();
    const peerId = String((await readJson(added))["id"]);
    const online = await waitForPeer(
      app,
      peerId,
      (item) => item["status"] === "online" && item["tracks"] === 2,
      "duplicate import",
    );
    expect(online["duplicates"]).toBe(1);

    const tracks = await dbTracks(app.filename);
    const duplicate = tracks.find((track) => track.title === "Remote Duplicate");
    const unique = tracks.find((track) => track.title === "Remote Unique");
    expect(duplicate?.missing).toBe(1);
    expect(unique?.missing).toBe(0);

    const listing = await app.handle(request("GET", "/api/v1/tracks?limit=50", auth()));
    expect(listing.status).toBe(200);
    const titles = asRecordArray((await readJson(listing))["items"]).map((item) => item["title"]);
    expect(titles).toContain("Local Song");
    expect(titles).toContain("Remote Unique");
    expect(titles).not.toContain("Remote Duplicate");

    await runScan(app);
    const afterRescan = await dbTracks(app.filename);
    expect(afterRescan.find((track) => track.id === unique?.id)?.missing).toBe(0);
    expect(afterRescan.find((track) => track.id === duplicate?.id)?.missing).toBe(1);

    await rm(localFile);
    await runScan(app);
    const afterLocalMissing = await dbTracks(app.filename);
    expect(afterLocalMissing.find((track) => track.title === "Local Song")?.missing).toBe(1);
    expect(afterLocalMissing.find((track) => track.title === "Remote Duplicate")?.missing).toBe(0);

    const visible = await app.handle(request("GET", "/api/v1/tracks?limit=50", auth()));
    const visibleTitles = asRecordArray((await readJson(visible))["items"]).map(
      (item) => item["title"],
    );
    expect(visibleTitles).toContain("Remote Duplicate");
    const afterVisible = await waitForPeer(app, peerId, () => true, "peer after local removal");
    expect(afterVisible["duplicates"]).toBe(0);
  });

  test("peer failures hide tracks after two failures, keep tags and playlists, and recovery restores the same ids", async () => {
    peer.state.tracks = [makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1", { title: "Keep Me" })];
    const added = await addPeer();
    const peerId = String((await readJson(added))["id"]);
    await waitForPeer(app, peerId, (item) => item["status"] === "online", "keep import");
    const [track] = await dbTracks(app.filename);
    if (track === undefined) throw new Error("missing imported track");

    const tag = await app.handle(
      request("POST", "/api/v1/tags", {
        ...mutate(),
        body: { facet: "genre", slug: "federation-keep", name: "Federation Keep" },
      }),
    );
    expect(tag.status).toBe(201);
    const tagId = String((await readJson(tag))["id"]);
    const tagged = await app.handle(
      request("PUT", `/api/v1/tracks/${track.id}/tags`, {
        ...mutate(),
        body: { assertions: [{ tagId }] },
      }),
    );
    expect(tagged.status).toBe(200);
    const playlist = await app.handle(
      request("POST", "/api/v1/playlists", {
        ...mutate(),
        body: { name: "Peer playlist", items: [{ trackId: track.id }] },
      }),
    );
    expect(playlist.status).toBe(201);
    const playlistId = String((await readJson(playlist))["id"]);

    await peer.stop();
    const firstFailure = await syncPeer(peerId);
    expect(firstFailure.status).toBe(200);
    expect(await readJson(firstFailure)).toMatchObject({ status: "online" });
    expect((await dbTracks(app.filename))[0]?.missing).toBe(0);

    const secondFailure = await syncPeer(peerId);
    expect(secondFailure.status).toBe(200);
    expect(await readJson(secondFailure)).toMatchObject({ status: "offline" });
    const hidden = await dbTracks(app.filename);
    expect(hidden).toHaveLength(1);
    expect(hidden[0]?.id).toBe(track.id);
    expect(hidden[0]?.missing).toBe(1);

    const kept = await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const tags = yield* sql<{ tag_id: string }>`
          SELECT tag_id FROM track_tags WHERE track_id = ${track.id}`;
        const items = yield* sql<{ track_id: string }>`
          SELECT track_id FROM playlist_items WHERE playlist_id = ${playlistId}`;
        return { tags, items };
      }),
    );
    expect(kept.tags.map((item) => item.tag_id)).toContain(tagId);
    expect(kept.items.map((item) => item.track_id)).toContain(track.id);

    await peer.start();
    const recovered = await syncPeer(peerId);
    expect(recovered.status).toBe(200);
    expect(await readJson(recovered)).toMatchObject({ status: "online", tracks: 1 });
    const back = await dbTracks(app.filename);
    expect(back).toHaveLength(1);
    expect(back[0]?.id).toBe(track.id);
    expect(back[0]?.missing).toBe(0);
    const tagsAfter = await app.handle(request("GET", `/api/v1/tracks/${track.id}/tags`, auth()));
    expect(tagsAfter.status).toBe(200);
    expect(
      asRecordArray((await readJson(tagsAfter))["items"]).some(
        (item) => asRecord(item["tag"])["id"] === tagId,
      ),
    ).toBe(true);
  });

  test("a refused token marks the peer unauthorized at once and recovers after the token works again", async () => {
    peer.state.tracks = [makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1")];
    const added = await addPeer();
    const peerId = String((await readJson(added))["id"]);
    await waitForPeer(app, peerId, (item) => item["status"] === "online", "auth import");
    const [track] = await dbTracks(app.filename);
    if (track === undefined) throw new Error("missing track");

    peer.state.mode = "unauthorized";
    const refused = await syncPeer(peerId);
    expect(refused.status).toBe(200);
    expect(await readJson(refused)).toMatchObject({ status: "unauthorized" });
    const hidden = await dbTracks(app.filename);
    expect(hidden[0]?.id).toBe(track.id);
    expect(hidden[0]?.missing).toBe(1);

    peer.state.mode = "ok";
    const restored = await syncPeer(peerId);
    expect(restored.status).toBe(200);
    expect(await readJson(restored)).toMatchObject({ status: "online", tracks: 1 });
    const visible = await dbTracks(app.filename);
    expect(visible[0]?.id).toBe(track.id);
    expect(visible[0]?.missing).toBe(0);
  });

  test("removing erases the token and hides tracks, and re-adding revives the same peer and track ids", async () => {
    peer.state.tracks = [makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1", { title: "Revived" })];
    const added = await addPeer();
    const addedBody = await readJson(added);
    const peerId = String(addedBody["id"]);
    await waitForPeer(app, peerId, (item) => item["status"] === "online", "revive import");
    const [track] = await dbTracks(app.filename);
    if (track === undefined) throw new Error("missing track");

    const removed = await app.handle(
      request("DELETE", `/api/v1/federation/peers/${peerId}`, mutate()),
    );
    expect(removed.status).toBe(204);
    const removedRow = await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql<{ token_enc: string | null; removed_at: string | null }>`
          SELECT token_enc, removed_at FROM federation_peers WHERE id = ${peerId}`;
        return rows[0];
      }),
    );
    expect(removedRow?.token_enc).toBeNull();
    expect(removedRow?.removed_at).not.toBeNull();
    const hidden = await dbTracks(app.filename);
    expect(hidden).toHaveLength(1);
    expect(hidden[0]?.missing).toBe(1);
    const emptyState = await app.handle(request("GET", "/api/v1/federation", auth()));
    expect(asRecordArray((await readJson(emptyState))["peers"])).toHaveLength(0);

    const readded = await addPeer();
    expect(readded.status).toBe(201);
    const readdedBody = await readJson(readded);
    expect(readdedBody["id"]).toBe(peerId);
    await waitForPeer(app, peerId, (item) => item["status"] === "online", "readd import");
    const restored = await dbTracks(app.filename);
    expect(restored).toHaveLength(1);
    expect(restored[0]?.id).toBe(track.id);
    expect(restored[0]?.missing).toBe(0);
  });

  test("keeps the import when a cover is not an image and retries it on the next check", async () => {
    peer.state.tracks = [
      makeTrack("aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1", {
        title: "With Cover",
        album: { title: "Cover Album", artist: "Main Artist", coverId: COVER_ID },
      }),
    ];
    peer.state.coverId = COVER_ID;
    peer.state.coverMime = "text/plain";
    peer.state.coverBytes = new TextEncoder().encode("not an image");
    const added = await addPeer();
    const peerId = String((await readJson(added))["id"]);
    await waitForPeer(
      app,
      peerId,
      (item) => item["status"] === "online" && item["tracks"] === 1,
      "cover failure import",
    );
    const before = await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql<{ cover_id: string | null }>`SELECT cover_id FROM albums`;
        return rows[0]?.cover_id ?? null;
      }),
    );
    expect(before).toBeNull();

    peer.state.coverMime = "image/png";
    peer.state.coverBytes = PNG_BYTES;
    const synced = await syncPeer(peerId);
    expect(synced.status).toBe(200);
    const after = await runDb(
      app.filename,
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql<{ cover_id: string | null }>`SELECT cover_id FROM albums`;
        return rows[0]?.cover_id ?? null;
      }),
    );
    expect(after).not.toBeNull();
  });
});
