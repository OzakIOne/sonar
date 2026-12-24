import { rm } from "node:fs/promises";
import { NodeFileSystem, NodeHttpClient } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import { serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { jsonRequest, readJsonObject } from "../http/test-helpers.ts";
import {
  PEER_TOKEN,
  SECRET,
  createTestApp,
  makeTrack,
  startFakePeer,
  waitForPeer,
  waitUntil,
  type FakePeer,
  type TestApp,
} from "../http/test/federation-kit.ts";
import { startPollRound } from "./poll.ts";

const FIRST = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa1";
const SECOND = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaa2";

let app: TestApp;
let stuck: FakePeer;
let healthy: FakePeer;

beforeEach(async () => {
  app = await createTestApp();
  stuck = await startFakePeer();
  healthy = await startFakePeer();
  healthy.state.serverId = "33333333-3333-7333-8333-333333333333";
});

afterEach(async () => {
  await stuck.stop();
  await healthy.stop();
  await app.dispose();
  await rm(app.root, { recursive: true, force: true });
});

const waitForTracks = (peerId: string, tracks: number) =>
  waitForPeer(
    app,
    peerId,
    (item) => item["status"] === "online" && item["tracks"] === tracks,
    `${tracks} tracks`,
  );

const link = async (peer: FakePeer) => {
  const added = await app.handle(
    jsonRequest("POST", "/api/v1/federation/peers", {
      cookie: app.cookie,
      csrf: app.csrf,
      body: { name: "PC", url: peer.url(), token: PEER_TOKEN },
    }),
  );
  const peerId = String((await readJsonObject(added))["id"]);
  await waitForTracks(peerId, 1);
  return peerId;
};

test("keeps checking the other servers while one of them is stuck", async () => {
  stuck.state.tracks = [makeTrack(FIRST)];
  healthy.state.tracks = [makeTrack(FIRST)];
  await link(stuck);
  const healthyId = await link(healthy);

  stuck.state.revision = "stuck-revision";
  stuck.state.importFailure = "silent";
  stuck.requests.length = 0;

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* startPollRound;
      yield* Effect.promise(() =>
        waitUntil(
          async () => stuck.requests.some((item) => item.query.includes("limit=500")),
          "stuck import",
        ),
      );
      healthy.state.tracks = [makeTrack(FIRST), makeTrack(SECOND)];
      healthy.state.revision = "next-revision";
      yield* startPollRound;
      const updated = yield* Effect.promise(() => waitForTracks(healthyId, 2));
      expect(updated["status"]).toBe("online");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          databaseLayer({ filename: app.filename }),
          serverConfigLayer({ secret: SECRET, databasePath: app.filename }),
          NodeFileSystem.layer,
          NodeHttpClient.layerNodeHttp,
        ),
      ),
    ),
  );
});
