import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { rememberListenbrainzUsername } from "../repositories/scrobbles.ts";
import { createWebHandler } from "./app.ts";
import {
  csrfOf,
  jsonRequest as request,
  readJsonObject as readJson,
  sessionCookie,
} from "./test-helpers.ts";

const SECRET = "test-secret";

const ARTIST_ID = "00000000-0000-7000-8000-000000000001";
const OTHER_ARTIST_ID = "00000000-0000-7000-8000-000000000002";
const ALBUM_ID = "00000000-0000-7000-8000-000000000010";

const TRACK_MBID = "00000000-0000-7000-8000-000000000100";
const TRACK_IDENTITY = "00000000-0000-7000-8000-000000000101";
const TRACK_SIMILAR = "00000000-0000-7000-8000-000000000102";
const TRACK_RECENT = "00000000-0000-7000-8000-000000000103";
const TRACK_MISSING = "00000000-0000-7000-8000-000000000104";

const RECORDING_MBID = "11111111-0000-7000-8000-000000000001";
const RECORDING_IDENTITY = "11111111-0000-7000-8000-000000000002";
const RECORDING_SIMILAR = "11111111-0000-7000-8000-000000000003";
const RECORDING_RECENT = "11111111-0000-7000-8000-000000000004";
const RECORDING_MISSING = "11111111-0000-7000-8000-000000000005";
const RECORDING_ABSENT = "11111111-0000-7000-8000-000000000006";

const USER_AGENT = "Sonar/1.0.0";

interface CapturedRequest {
  readonly path: string;
  readonly authorization: string | undefined;
  readonly userAgent: string | undefined;
}

interface FakeAnswer {
  readonly status: number;
  readonly body: unknown;
}

type FakeUpstream = (path: string) => FakeAnswer | undefined;

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
  readonly csrf: string;
}

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

const listen = (server: Server): Promise<string> =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });

const discard = (incoming: IncomingMessage): Promise<void> =>
  new Promise((resolve, reject) => {
    incoming.on("data", () => undefined);
    incoming.on("end", () => resolve());
    incoming.on("error", reject);
  });

const startFake = async (upstream: FakeUpstream) => {
  const requests: CapturedRequest[] = [];
  const server = createServer((incoming, outgoing) => {
    void discard(incoming).then(() => {
      const path = incoming.url ?? "";
      requests.push({
        path,
        authorization: incoming.headers.authorization,
        userAgent: incoming.headers["user-agent"],
      });
      const answer = upstream(path.split("?")[0] ?? "");
      if (answer === undefined) {
        outgoing.writeHead(404, { "content-type": "application/json" });
        outgoing.end("{}");
        return;
      }
      if (answer.status === 204) {
        outgoing.writeHead(204);
        outgoing.end();
        return;
      }
      outgoing.writeHead(answer.status, { "content-type": "application/json" });
      outgoing.end(JSON.stringify(answer.body));
    });
  });
  const url = await listen(server);
  return { server, requests, url };
};

const seedLibrary = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
      (${ARTIST_ID}, 'QB9', 'QB9', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      (${OTHER_ARTIST_ID}, 'Noir Désir', 'Noir Désir', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
      (${ALBUM_ID}, 'Nuit Blanche', 'Nuit Blanche', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, mbid, missing,
        added_at, updated_at) VALUES
      (${TRACK_MBID}, 'Nuit Blanche', ${ALBUM_ID}, 2000, '/tmp/a.flac', 'flac', ${RECORDING_MBID}, 0,
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      (${TRACK_IDENTITY}, 'Aurore', ${ALBUM_ID}, 3000, '/tmp/b.flac', 'flac', NULL, 0,
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      (${TRACK_SIMILAR}, 'Cendre', ${ALBUM_ID}, 4000, '/tmp/c.flac', 'flac', NULL, 0,
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      (${TRACK_RECENT}, 'Déjà entendu', ${ALBUM_ID}, 5000, '/tmp/d.flac', 'flac', ${RECORDING_RECENT}, 0,
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'),
      (${TRACK_MISSING}, 'Manquante', ${ALBUM_ID}, 6000, '/tmp/e.flac', 'flac', ${RECORDING_MISSING}, 1,
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      (${TRACK_MBID}, ${ARTIST_ID}, 0, 'primary'),
      (${TRACK_IDENTITY}, ${ARTIST_ID}, 0, 'primary'),
      (${TRACK_SIMILAR}, ${OTHER_ARTIST_ID}, 0, 'primary'),
      (${TRACK_RECENT}, ${OTHER_ARTIST_ID}, 0, 'primary'),
      (${TRACK_MISSING}, ${OTHER_ARTIST_ID}, 0, 'primary')`;
  });

const seedPlays = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO plays (id, user_id, track_id, played_at, duration_played_ms, source,
        scrobbled, created_at) VALUES
      ('00000000-0000-7000-8000-000000000200', ${userId}, ${TRACK_MBID},
        '2025-01-01T00:00:00Z', 2000, 'web', 0, '2025-01-01T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000201', ${userId}, ${TRACK_MBID},
        '2025-01-02T00:00:00Z', 2000, 'web', 0, '2025-01-02T00:00:00Z'),
      ('00000000-0000-7000-8000-000000000202', ${userId}, ${TRACK_RECENT},
        ${new Date().toISOString()}, 5000, 'web', 0, '2026-01-01T00:00:00Z')`;
  });

const createApp = async (
  config: Record<string, unknown>,
  options: { readonly plays: boolean } = { plays: true },
): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-recommendations-${randomUUID()}.db`);
  const layer = databaseLayer({ filename });
  await Effect.runPromise(Effect.provide(runMigrations, layer));
  await Effect.runPromise(Effect.provide(seedLibrary(), layer));
  const web = createWebHandler({
    filename,
    secret: SECRET,
    config: { musicbrainzIntervalMs: 0, ...config },
  });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const cookie = sessionCookie(setup);
  const body = await readJson(setup);
  const ownerId = asString((body["user"] as Record<string, unknown>)["id"]);
  if (options.plays) await Effect.runPromise(Effect.provide(seedPlays(ownerId), layer));
  return {
    handle: web.handler,
    dispose: web.dispose,
    filename,
    cookie,
    csrf: csrfOf(body),
  };
};

const validToken = {
  code: 200,
  message: "Token valid.",
  valid: true,
  user_name: "clement",
};

const collaborativeAnswer = (
  payload: { readonly recordingMbid: string; readonly score: number }[],
) => ({
  payload: {
    count: payload.length,
    entity: "recording",
    mbids: payload.map((entry) => ({
      recording_mbid: entry.recordingMbid,
      score: entry.score,
    })),
    user_name: "clement",
  },
});

let identitySeed = 0;

const identityAnswer = (title: string, artist: string) => {
  identitySeed += 1;
  return {
    id: `22222222-0000-7000-8000-00000000000${identitySeed}`,
    title,
    "artist-credit": [{ name: artist, artist: { name: artist } }],
  };
};

const linkListenBrainz = (app: TestApp, token: string) =>
  app.handle(
    request("PATCH", "/api/v1/settings/scrobbling", {
      cookie: app.cookie,
      csrf: app.csrf,
      body: { enabled: true, listenbrainzToken: token },
    }),
  );

const recommendations = (app: TestApp, query = "") =>
  app.handle(request("GET", `/api/v1/recommendations${query}`, { cookie: app.cookie }));

describe("recommendations", () => {
  let app: TestApp | undefined;

  afterEach(async () => {
    if (app === undefined) return;
    await app.dispose();
    await rm(app.filename, { force: true });
    await rm(`${app.filename}-wal`, { force: true });
    await rm(`${app.filename}-shm`, { force: true });
    app = undefined;
  });

  const upstreamFor = (fake: { readonly url: string }) => ({
    listenbrainzApiUrl: fake.url,
    listenbrainzLabsUrl: fake.url,
    musicbrainzApiUrl: fake.url,
  });

  test("orders collaborative filtering before similarities and matches identities", async () => {
    const fake = await startFake((path) => {
      if (path === "/1/validate-token") return { status: 200, body: validToken };
      if (path.startsWith("/1/cf/recommendation/user/clement/recording")) {
        return {
          status: 200,
          body: collaborativeAnswer([
            { recordingMbid: RECORDING_MBID, score: 0.9 },
            { recordingMbid: RECORDING_IDENTITY, score: 0.8 },
            { recordingMbid: RECORDING_RECENT, score: 0.7 },
            { recordingMbid: RECORDING_MISSING, score: 0.6 },
          ]),
        };
      }
      if (path === "/similar-recordings/json") {
        return {
          status: 200,
          body: [
            {
              recording_mbid: RECORDING_SIMILAR,
              recording_name: "Cendre",
              artist_credit_name: "Noir Désir",
              score: 500,
            },
          ],
        };
      }
      if (path === `/recording/${RECORDING_IDENTITY}`) {
        return { status: 200, body: identityAnswer("Aurore", "QB9") };
      }
      if (path === `/recording/${RECORDING_MISSING}`) {
        return { status: 200, body: identityAnswer("Manquante", "Fantôme") };
      }
      return undefined;
    });
    try {
      app = await createApp(upstreamFor(fake));
      await linkListenBrainz(app, "lb-token");

      const response = await recommendations(app);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      const body = await readJson(response);
      expect(body["state"]).toBe("ready");
      expect(body["sources"]).toEqual(["collaborative_filtering", "similar_recording"]);
      const items = body["items"] as ReadonlyArray<Record<string, unknown>>;
      expect(items.map((item) => item["title"])).toEqual(["Nuit Blanche", "Aurore", "Cendre"]);
      expect(items[0]?.["basis"]).toBe("collaborative_filtering");
      expect(items[0]?.["seed"]).toBeNull();
      expect(items[1]?.["basis"]).toBe("collaborative_filtering");
      expect(items[2]?.["basis"]).toBe("similar_recording");
      expect(items[2]?.["seed"]).toEqual({ trackId: TRACK_MBID, title: "Nuit Blanche" });
      expect(items.some((item) => item["id"] === TRACK_RECENT)).toBe(false);
      expect(items.some((item) => item["id"] === TRACK_MISSING)).toBe(false);

      const validation = fake.requests.filter((entry) => entry.path === "/1/validate-token");
      expect(validation).toHaveLength(1);
      expect(validation[0]?.authorization).toBe("Token lb-token");
      expect(validation[0]?.userAgent).toBe(USER_AGENT);
      expect(fake.requests.some((entry) => entry.path.startsWith("/recording/"))).toBe(true);

      const status = await app.handle(
        request("GET", "/api/v1/settings/scrobbling", { cookie: app.cookie }),
      );
      expect((await readJson(status))["listenbrainzUsername"]).toBe("clement");

      await recommendations(app);
      expect(fake.requests.filter((entry) => entry.path === "/1/validate-token")).toHaveLength(1);
    } finally {
      fake.server.close();
    }
  });

  test("neither starts from nor proposes a track the account rated 1 or 2", async () => {
    const fake = await startFake((path) => {
      if (path === "/1/validate-token") return { status: 200, body: validToken };
      if (path.startsWith("/1/cf/recommendation/user/clement/recording")) {
        return {
          status: 200,
          body: collaborativeAnswer([{ recordingMbid: RECORDING_MBID, score: 0.9 }]),
        };
      }
      return undefined;
    });
    try {
      app = await createApp(upstreamFor(fake));
      await linkListenBrainz(app, "lb-token");
      const rate = await app.handle(
        request("PATCH", `/api/v1/annotations/track/${TRACK_MBID}`, {
          cookie: app.cookie,
          csrf: app.csrf,
          body: { rating: 2 },
        }),
      );
      expect(rate.status).toBe(200);

      expect(await readJson(await recommendations(app))).toMatchObject({
        state: "empty",
        reason: "no_local_match",
      });
      expect(fake.requests.some((entry) => entry.path === "/similar-recordings/json")).toBe(false);
    } finally {
      fake.server.close();
    }
  });

  test("keeps collaborative filtering when a similarity source fails", async () => {
    const fake = await startFake((path) => {
      if (path === "/1/validate-token") return { status: 200, body: validToken };
      if (path === "/1/cf/recommendation/user/clement/recording") {
        return {
          status: 200,
          body: collaborativeAnswer([{ recordingMbid: RECORDING_MBID, score: 0.9 }]),
        };
      }
      if (path === "/similar-recordings/json") return { status: 500, body: {} };
      return undefined;
    });
    try {
      app = await createApp(upstreamFor(fake));
      await linkListenBrainz(app, "lb-token");
      const body = await readJson(await recommendations(app));
      expect(body["state"]).toBe("ready");
      expect(body["sources"]).toEqual(["collaborative_filtering"]);
      expect((body["items"] as ReadonlyArray<unknown>).length).toBe(1);
    } finally {
      fake.server.close();
    }
  });

  test("answers provider_unavailable when every source fails", async () => {
    const fake = await startFake((path) => {
      if (path.startsWith("/1/")) return { status: 500, body: {} };
      if (path === "/similar-recordings/json") return { status: 500, body: {} };
      return undefined;
    });
    try {
      app = await createApp(upstreamFor(fake));
      await linkListenBrainz(app, "lb-token");
      const response = await recommendations(app);
      expect(response.status).toBe(503);
      expect((await readJson(response))["code"]).toBe("provider_unavailable");
    } finally {
      fake.server.close();
    }
  });

  test("answers no_signal without a linked account or a seed", async () => {
    const fake = await startFake(() => undefined);
    try {
      app = await createApp(upstreamFor(fake), { plays: false });
      const body = await readJson(await recommendations(app));
      expect(body).toEqual({ state: "empty", reason: "no_signal" });
      expect(fake.requests).toHaveLength(0);
    } finally {
      fake.server.close();
    }
  });

  test("sends no listening data to ListenBrainz for an unlinked account", async () => {
    const fake = await startFake(() => undefined);
    try {
      app = await createApp(upstreamFor(fake));
      const body = await readJson(await recommendations(app));
      expect(body).toEqual({ state: "empty", reason: "no_signal" });
      expect(fake.requests).toHaveLength(0);
    } finally {
      fake.server.close();
    }
  });

  test("answers no_signal when a source answers without any candidate", async () => {
    const fake = await startFake((path) => {
      if (path === "/1/validate-token") return { status: 200, body: validToken };
      if (path === "/1/cf/recommendation/user/clement/recording")
        return { status: 204, body: null };
      if (path === "/similar-recordings/json") return { status: 200, body: [] };
      return undefined;
    });
    try {
      app = await createApp(upstreamFor(fake));
      await linkListenBrainz(app, "lb-token");
      const body = await readJson(await recommendations(app));
      expect(body).toEqual({ state: "empty", reason: "no_signal" });
    } finally {
      fake.server.close();
    }
  });

  test("answers no_local_match when nothing matches the library", async () => {
    const fake = await startFake((path) => {
      if (path === "/1/validate-token") return { status: 200, body: validToken };
      if (path.startsWith("/1/cf/")) {
        return {
          status: 200,
          body: collaborativeAnswer([{ recordingMbid: RECORDING_ABSENT, score: 0.9 }]),
        };
      }
      if (path === `/recording/${RECORDING_ABSENT}`) {
        return { status: 200, body: identityAnswer("Inconnue", "Personne") };
      }
      if (path === "/similar-recordings/json") return { status: 200, body: [] };
      return undefined;
    });
    try {
      app = await createApp(upstreamFor(fake));
      await linkListenBrainz(app, "lb-token");
      const body = await readJson(await recommendations(app));
      expect(body).toEqual({ state: "empty", reason: "no_local_match" });
    } finally {
      fake.server.close();
    }
  });

  test("spends the identity budget on recordings it has not described yet", async () => {
    const unknown = [1, 2, 3, 4].map((index) => `33333333-0000-7000-8000-00000000000${index}`);
    const fake = await startFake((path) => {
      if (path === "/1/validate-token") return { status: 200, body: validToken };
      if (path.startsWith("/1/cf/")) {
        return {
          status: 200,
          body: collaborativeAnswer([
            ...unknown.map((recordingMbid, index) => ({ recordingMbid, score: 0.9 - index / 10 })),
            { recordingMbid: RECORDING_IDENTITY, score: 0.1 },
          ]),
        };
      }
      if (path === `/recording/${RECORDING_IDENTITY}`) {
        return { status: 200, body: identityAnswer("Aurore", "QB9") };
      }
      if (path === "/similar-recordings/json") return { status: 200, body: [] };
      return undefined;
    });
    const lookups = () => fake.requests.filter((entry) => entry.path.startsWith("/recording/"));
    try {
      app = await createApp(upstreamFor(fake));
      await linkListenBrainz(app, "lb-token");

      expect(await readJson(await recommendations(app))).toEqual({
        state: "empty",
        reason: "no_local_match",
      });
      expect(lookups()).toHaveLength(3);

      const second = await readJson(await recommendations(app));
      expect(second["state"]).toBe("ready");
      expect(
        (second["items"] as ReadonlyArray<Record<string, unknown>>).map((item) => item["id"]),
      ).toEqual([TRACK_IDENTITY]);
      expect(lookups()).toHaveLength(5);

      await recommendations(app);
      expect(lookups()).toHaveLength(5);
    } finally {
      fake.server.close();
    }
  });

  test("honours the limit and rejects an invalid one", async () => {
    const fake = await startFake((path) => {
      if (path === "/1/validate-token") return { status: 200, body: validToken };
      if (path === "/1/cf/recommendation/user/clement/recording") {
        return {
          status: 200,
          body: collaborativeAnswer([
            { recordingMbid: RECORDING_MBID, score: 0.9 },
            { recordingMbid: RECORDING_RECENT, score: 0.8 },
          ]),
        };
      }
      if (path === "/similar-recordings/json") return { status: 200, body: [] };
      return undefined;
    });
    try {
      app = await createApp({ ...upstreamFor(fake), recommendationsOffline: false });
      await linkListenBrainz(app, "lb-token");
      const body = await readJson(await recommendations(app, "?limit=1"));
      expect((body["items"] as ReadonlyArray<unknown>).length).toBe(1);
      expect((await recommendations(app, "?limit=0")).status).toBe(422);
      expect((await recommendations(app, "?limit=51")).status).toBe(422);
      expect((await recommendations(app, "?limit=beaucoup")).status).toBe(422);
      expect((await recommendations(app, "?limit=1e1")).status).toBe(422);
      expect((await recommendations(app, "?limit=0x10")).status).toBe(422);
    } finally {
      fake.server.close();
    }
  });

  test("answers disabled when the server turned recommendations off", async () => {
    app = await createApp({ recommendationsOffline: true });
    const body = await readJson(await recommendations(app));
    expect(body).toEqual({ state: "empty", reason: "disabled" });
  });

  test("keeps ListenBrainz state per account", async () => {
    const fake = await startFake((path) => {
      if (path === "/1/validate-token") return { status: 200, body: validToken };
      if (path === "/1/cf/recommendation/user/clement/recording") {
        return {
          status: 200,
          body: collaborativeAnswer([{ recordingMbid: RECORDING_MBID, score: 0.9 }]),
        };
      }
      if (path === "/similar-recordings/json") return { status: 200, body: [] };
      return undefined;
    });
    try {
      app = await createApp(upstreamFor(fake));
      await linkListenBrainz(app, "lb-token");
      await recommendations(app);

      const created = await app.handle(
        request("POST", "/api/v1/users", {
          cookie: app.cookie,
          csrf: app.csrf,
          body: { username: "lea", password: "member password" },
        }),
      );
      expect(created.status).toBe(201);
      const login = await app.handle(
        request("POST", "/api/v1/auth/login", {
          body: { username: "lea", password: "member password" },
        }),
      );
      const memberCookie = sessionCookie(login);
      const memberSettings = await app.handle(
        request("GET", "/api/v1/settings/scrobbling", { cookie: memberCookie }),
      );
      expect((await readJson(memberSettings))["listenbrainzUsername"]).toBeNull();
      const memberRecommendations = await app.handle(
        request("GET", "/api/v1/recommendations", { cookie: memberCookie }),
      );
      expect(await readJson(memberRecommendations)).toEqual({
        state: "empty",
        reason: "no_signal",
      });
    } finally {
      fake.server.close();
    }
  });

  test("asks ListenBrainz about a rejected token only once", async () => {
    const fake = await startFake((path) => {
      if (path === "/1/validate-token") {
        return { status: 200, body: { code: 200, message: "Invalid token.", valid: false } };
      }
      if (path === "/similar-recordings/json") return { status: 200, body: [] };
      return undefined;
    });
    try {
      app = await createApp(upstreamFor(fake));
      await linkListenBrainz(app, "expired-token");
      await recommendations(app);
      await recommendations(app);
      expect(fake.requests.filter((entry) => entry.path === "/1/validate-token")).toHaveLength(1);

      await linkListenBrainz(app, "fresh-token");
      await recommendations(app);
      expect(fake.requests.filter((entry) => entry.path === "/1/validate-token")).toHaveLength(2);
    } finally {
      fake.server.close();
    }
  });

  test("drops an account name read from a token that was replaced meanwhile", async () => {
    app = await createApp({});
    await linkListenBrainz(app, "current-token");
    const stored = await Effect.runPromise(
      Effect.provide(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const rows = yield* sql<{ user_id: string; listenbrainz_token_enc: string }>`
            SELECT user_id, listenbrainz_token_enc FROM user_settings`;
          const row = rows[0];
          if (row === undefined) return [];
          yield* rememberListenbrainzUsername({
            userId: row.user_id,
            tokenEnc: "a-token-replaced-meanwhile",
            username: "stale",
          });
          const before = yield* sql<{ listenbrainz_username: string | null }>`
            SELECT listenbrainz_username FROM user_settings`;
          yield* rememberListenbrainzUsername({
            userId: row.user_id,
            tokenEnc: row.listenbrainz_token_enc,
            username: "clement",
          });
          const after = yield* sql<{ listenbrainz_username: string | null }>`
            SELECT listenbrainz_username FROM user_settings`;
          return [before[0]?.listenbrainz_username, after[0]?.listenbrainz_username];
        }),
        databaseLayer({ filename: app.filename }),
      ),
    );
    expect(stored).toEqual([null, "clement"]);
  });

  test("requires a session", async () => {
    app = await createApp({});
    const response = await app.handle(request("GET", "/api/v1/recommendations"));
    expect(response.status).toBe(401);
  });
});
