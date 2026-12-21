import { randomUUID, createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import * as settingsRepo from "../repositories/scrobbles.ts";
import { encryptSecret } from "../scrobble/crypto.ts";
import { createWebHandler } from "./app.ts";
import { jsonRequest as request, readJsonObject as readJson } from "./test-helpers.ts";

const TRACK_ID = "00000000-0000-7000-8000-000000000100";
const RECORDING_MBID = "33333333-0000-7000-8000-000000000001";
const RELEASE_MBID = "33333333-0000-7000-8000-000000000002";
const ARTIST_MBID = "33333333-0000-7000-8000-000000000003";
const SECRET = "test-secret";
const LASTFM_KEY = "lastfm-key";
const LASTFM_SECRET = "lastfm-shared";

interface CapturedRequest {
  readonly path: string;
  readonly authorization: string | undefined;
  readonly body: string;
}

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
  readonly csrf: string;
}

const asString = (value: unknown): string => (typeof value === "string" ? value : "");

const readBody = (incoming: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    incoming.on("error", reject);
  });

const startFakeService = (
  status: number,
): Promise<{ server: Server; requests: CapturedRequest[]; url: string }> =>
  new Promise((resolve) => {
    const requests: CapturedRequest[] = [];
    const server = createServer((incoming, outgoing) => {
      void readBody(incoming).then((body) => {
        requests.push({
          path: incoming.url ?? "",
          authorization: incoming.headers.authorization,
          body,
        });
        outgoing.writeHead(status, { "content-type": "application/json" });
        outgoing.end(
          status === 200
            ? JSON.stringify({ status: "ok", scrobbles: { "@attr": { accepted: 1 } } })
            : "{}",
        );
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve({ server, requests, url: `http://127.0.0.1:${port}` });
    });
  });

const seed = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO artists (id, name, sort_name, mbid, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000001', 'QB9', 'QB9', ${ARTIST_MBID},
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO albums (id, title, sort_title, mbid, added_at, updated_at) VALUES
      ('00000000-0000-7000-8000-000000000010', 'Nuit Blanche', 'Nuit Blanche', ${RELEASE_MBID},
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, mbid, added_at, updated_at)
      VALUES (${TRACK_ID}, 'Nuit Blanche', '00000000-0000-7000-8000-000000000010', 2000, '/tmp/d.flac', 'flac',
        ${RECORDING_MBID}, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      (${TRACK_ID}, '00000000-0000-7000-8000-000000000001', 0, 'primary')`;
  });

const createApp = async (config: Record<string, unknown>): Promise<TestApp> => {
  const filename = join(tmpdir(), `sonar-delivery-${randomUUID()}.db`);
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  await Effect.runPromise(Effect.provide(seed(), databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: SECRET,
    config: { scrobbleOffline: false, ...config },
  });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const cookies = setup.headers.getSetCookie();
  const cookie =
    (cookies.find((value) => value.startsWith("sonar_session=")) ?? "").split(";")[0] ?? "";
  const body = await readJson(setup);
  return {
    handle: web.handler,
    dispose: web.dispose,
    filename,
    cookie,
    csrf: asString(body["csrfToken"]),
  };
};

const waitForDelivery = async (app: TestApp): Promise<Record<string, unknown>> => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await app.handle(
      request("GET", "/api/v1/settings/scrobbling", { cookie: app.cookie }),
    );
    const body = await readJson(response);
    if (Number(body["pendingScrobbles"]) === 0) return body;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("delivery did not complete");
};

describe("scrobble delivery", () => {
  let app: TestApp;

  afterEach(async () => {
    await app.dispose();
    await rm(app.filename, { force: true });
    await rm(`${app.filename}-wal`, { force: true });
    await rm(`${app.filename}-shm`, { force: true });
  });

  const mutate = () => ({ cookie: app.cookie, csrf: app.csrf });
  const scrobble = (durationPlayedMs: number) =>
    app.handle(
      request("POST", "/api/v1/scrobbles", {
        ...mutate(),
        body: {
          trackId: TRACK_ID,
          playedAt: "2026-01-01T00:00:00Z",
          durationPlayedMs,
          source: "pwa",
        },
      }),
    );

  test("delivers to ListenBrainz and marks the play scrobbled", async () => {
    const fake = await startFakeService(200);
    try {
      app = await createApp({ listenbrainzApiUrl: fake.url });
      await app.handle(
        request("PATCH", "/api/v1/settings/scrobbling", {
          ...mutate(),
          body: { enabled: true, listenbrainzToken: "lb-token" },
        }),
      );
      expect((await scrobble(1000)).status).toBe(201);
      await waitForDelivery(app);

      expect(fake.requests.length).toBeGreaterThanOrEqual(1);
      const delivered = fake.requests.find((entry) => entry.path === "/1/submit-listens");
      expect(delivered).toBeDefined();
      expect(delivered?.authorization).toBe("Token lb-token");
      expect(delivered?.body).toContain("Nuit Blanche");
      const listen = JSON.parse(delivered?.body ?? "{}") as {
        payload: ReadonlyArray<{ track_metadata: Record<string, unknown> }>;
      };
      const metadata = listen.payload[0]?.track_metadata ?? {};
      expect(metadata["artist_name"]).toBe("QB9");
      expect(metadata["release_name"]).toBe("Nuit Blanche");
      expect(metadata["additional_info"]).toMatchObject({
        submission_client: "Sonar",
        duration_ms: 2000,
        recording_mbid: RECORDING_MBID,
        release_mbid: RELEASE_MBID,
        artist_mbids: [ARTIST_MBID],
      });

      const plays = await app.handle(request("GET", "/api/v1/scrobbles", { cookie: app.cookie }));
      const items = (await readJson(plays))["items"] as ReadonlyArray<Record<string, unknown>>;
      expect(items[0]?.["scrobbled"]).toBe(true);
    } finally {
      fake.server.close();
    }
  });

  test("delivers a signed Last.fm scrobble", async () => {
    const fake = await startFakeService(200);
    try {
      app = await createApp({
        listenbrainzApiUrl: fake.url,
        lastfmApiUrl: `${fake.url}/2.0/`,
        lastfmApiKey: LASTFM_KEY,
        lastfmSharedSecret: LASTFM_SECRET,
      });
      const me = await app.handle(request("GET", "/api/v1/auth/me", { cookie: app.cookie }));
      const meBody = await readJson(me);
      const actualUserId = asString((meBody["user"] as Record<string, unknown>)["id"]);
      await Effect.runPromise(
        Effect.provide(
          settingsRepo.writeSettings(actualUserId, {
            lastfm: true,
            listenbrainz: false,
            listenbrainzTokenEnc: undefined,
            listenbrainzUsername: undefined,
            lastfmSessionEnc: encryptSecret(SECRET, "session-key"),
            lastfmUsername: "owner",
          }),
          databaseLayer({ filename: app.filename }),
        ),
      );

      expect((await scrobble(1000)).status).toBe(201);
      await waitForDelivery(app);
      const delivered = fake.requests.find((entry) => entry.path === "/2.0/");
      expect(delivered).toBeDefined();
      const params = new URLSearchParams(delivered?.body ?? "");
      expect(params.get("method")).toBe("track.scrobble");
      expect(params.get("sk")).toBe("session-key");
      const signature = params.get("api_sig") ?? "";
      expect(params.get("format")).toBe("json");
      params.delete("api_sig");
      params.delete("format");
      const expected = createHash("md5")
        .update(
          [...params.keys()]
            .sort()
            .map((key) => `${key}${params.get(key) ?? ""}`)
            .join("") + LASTFM_SECRET,
        )
        .digest("hex");
      expect(signature).toBe(expected);
    } finally {
      fake.server.close();
    }
  });

  test("keeps the scrobble pending when delivery fails", async () => {
    const fake = await startFakeService(500);
    try {
      app = await createApp({ listenbrainzApiUrl: fake.url });
      await app.handle(
        request("PATCH", "/api/v1/settings/scrobbling", {
          ...mutate(),
          body: { enabled: true, listenbrainzToken: "lb-token" },
        }),
      );
      expect((await scrobble(1000)).status).toBe(201);
      await new Promise((resolve) => setTimeout(resolve, 400));
      const status = await app.handle(
        request("GET", "/api/v1/settings/scrobbling", { cookie: app.cookie }),
      );
      const body = await readJson(status);
      expect(Number(body["pendingScrobbles"])).toBe(1);
      const plays = await app.handle(request("GET", "/api/v1/scrobbles", { cookie: app.cookie }));
      const items = (await readJson(plays))["items"] as ReadonlyArray<Record<string, unknown>>;
      expect(items[0]?.["scrobbled"]).toBe(false);
    } finally {
      fake.server.close();
    }
  });
});
