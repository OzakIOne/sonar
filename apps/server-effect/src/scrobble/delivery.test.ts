import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeHttpClient } from "@effect/platform-node";
import { Deferred, Effect, Fiber, Layer, Schema } from "effect";
import { HttpClient } from "effect/http";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { expect, test } from "vitest";
import { ServerConfig, serverConfigLayer } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { emptyPluginHost } from "../plugins/host.ts";
import * as scrobbles from "../repositories/scrobbles.ts";
import { insertUser } from "../repositories/users.ts";
import { encryptSecret } from "./crypto.ts";
import { deliverForUser } from "./delivery.ts";

const SECRET = "test-secret";
const USER_ID = "00000000-0000-7000-8000-000000000001";
const TRACK_ID = "00000000-0000-7000-8000-000000000002";
const PLAYED_AT = "1970-01-01T00:00:00.000Z";

const ServerAddress = Schema.Struct({ port: Schema.Number });

const startUnfinishedLastfm = Effect.acquireRelease(
  Effect.promise(async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write('{"scrobbles":');
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return server;
  }),
  (server) =>
    Effect.promise(async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }),
);

const queuePlay = Effect.gen(function* () {
  yield* runMigrations;
  yield* insertUser({
    id: USER_ID,
    username: "owner",
    displayName: "Owner",
    passwordHash: "unused",
    role: "owner",
    createdAt: PLAYED_AT,
  });
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO tracks (id, title, duration_ms, path, format, added_at, updated_at)
    VALUES (${TRACK_ID}, 'Soleil', 1000, 'soleil.flac', 'flac', ${PLAYED_AT}, ${PLAYED_AT})`;
  yield* scrobbles.writeSettings(USER_ID, {
    lastfm: true,
    listenbrainz: undefined,
    listenbrainzTokenEnc: undefined,
    listenbrainzUsername: undefined,
    lastfmSessionEnc: encryptSecret(SECRET, "session"),
    lastfmUsername: "listener",
  });
  const play = yield* scrobbles.insertPlay({
    userId: USER_ID,
    trackId: TRACK_ID,
    playedAt: PLAYED_AT,
    durationPlayedMs: 1000,
    source: "web",
  });
  yield* scrobbles.queueOutbox(play.id, ["lastfm"]);
  yield* sql`UPDATE scrobble_outbox SET next_attempt_at = NULL`;
});

test("gives up on a Last.fm answer that starts and never ends", async () => {
  const root = await mkdtemp(join(tmpdir(), "sonar-scrobble-"));
  const program = Effect.gen(function* () {
    const server = yield* startUnfinishedLastfm;
    const address = Schema.decodeUnknownSync(ServerAddress)(server.address());
    yield* queuePlay;
    const answered = yield* Deferred.make<void>();
    const client = yield* HttpClient.HttpClient;
    const config = yield* ServerConfig;
    const delivery = yield* Effect.forkChild(
      deliverForUser({
        userId: USER_ID,
        config: {
          ...config,
          scrobbleOffline: false,
          lastfmApiUrl: `http://127.0.0.1:${address.port}/`,
          lastfmApiKey: "key",
          lastfmSharedSecret: "shared",
        },
        scrobblers: emptyPluginHost().scrobblers,
      }).pipe(
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.tap(client, () => Deferred.succeed(answered, undefined)),
        ),
      ),
    );
    yield* Deferred.await(answered);
    yield* TestClock.adjust("10 seconds");
    return yield* Fiber.join(delivery);
  });
  const outcome = await Effect.runPromise(
    Effect.scoped(program).pipe(
      Effect.provide(
        Layer.mergeAll(
          databaseLayer({ filename: join(root, "sonar.db") }),
          serverConfigLayer({ secret: SECRET, databasePath: join(root, "sonar.db") }),
          NodeHttpClient.layerNodeHttp,
          TestClock.layer(),
        ),
      ),
    ),
  );
  expect(outcome).toEqual({ delivered: 0, failed: 1 });
  await rm(root, { recursive: true, force: true });
});
