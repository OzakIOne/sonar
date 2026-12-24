import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeFileSystem } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { serverConfigLayer } from "../../auth/server-config.ts";
import { databaseLayer } from "../../db/database.ts";
import { runMigrations } from "../../db/migrate.ts";
import { scanLibrary } from "../../library/scan.ts";
import { createWebHandler } from "../app.ts";
import {
  asRecordArray,
  csrfOf,
  jsonRequest as request,
  readJsonObject as readJson,
  sessionCookie,
} from "../test-helpers.ts";

export const SECRET = "test-secret";
export const PEER_TOKEN = "peer-federation-token-value";
export const PEER_SERVER_ID = "11111111-1111-7111-8111-111111111111";
export const COVER_ID = "22222222-2222-7222-8222-222222222222";
export const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
]);

export interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly root: string;
  readonly inboxDir: string;
  readonly libraryDir: string;
  readonly cacheDir: string;
  readonly cookie: string;
  readonly csrf: string;
}

export interface PeerTrack {
  readonly id: string;
  readonly title: string;
  readonly artists: ReadonlyArray<string>;
  readonly album: {
    readonly title: string;
    readonly artist: string;
    readonly coverId: string | null;
  } | null;
  readonly trackNo: number | null;
  readonly discNo: number | null;
  readonly durationMs: number;
  readonly format: "flac" | "m4a" | "mp3" | "opus" | "ogg" | "wav";
  readonly bitRate: number | null;
  readonly sampleRate: number | null;
  readonly channels: number | null;
  readonly sizeBytes: number | null;
  readonly contentHash: string | null;
  readonly explicit: boolean;
  readonly releaseDate: string | null;
  readonly loudnessLufs: number | null;
  readonly loudnessPeakDb: number | null;
}

export interface PeerState {
  serverId: string;
  revision: string;
  tracks: ReadonlyArray<PeerTrack>;
  pageSize: number | null;
  mode: "ok" | "unauthorized" | "redirect" | "invalid";
  importFailure: "invalid" | "oversize" | "silent" | null;
  reviseOnCursor: string | null;
  forcedCursor: string | null;
  coverId: string | null;
  coverBytes: Uint8Array;
  coverMime: string;
}

export interface FakePeer {
  readonly state: PeerState;
  readonly requests: Array<{
    readonly path: string;
    readonly query: string;
    readonly authorization: string | null;
  }>;
  readonly url: () => string;
  readonly start: () => Promise<void>;
  readonly stop: () => Promise<void>;
  readonly redirectHits: () => number;
}

export const makeTrack = (id: string, overrides: Partial<PeerTrack> = {}): PeerTrack => ({
  id,
  title: `Title ${id}`,
  artists: ["Main Artist"],
  album: { title: "Remote Album", artist: "Main Artist", coverId: null },
  trackNo: 1,
  discNo: 1,
  durationMs: 180_000,
  format: "flac",
  bitRate: 1000,
  sampleRate: 44_100,
  channels: 2,
  sizeBytes: 123_456,
  contentHash: null,
  explicit: false,
  releaseDate: "2024-01-01",
  loudnessLufs: null,
  loudnessPeakDb: null,
  ...overrides,
});

const listenOn = (server: Server, port: number) =>
  new Promise<number>((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      const address = server.address();
      resolve(typeof address === "object" && address !== null ? address.port : 0);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, "127.0.0.1");
  });

const sendJson = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
};

const writeOversized = (response: ServerResponse): void => {
  response.writeHead(200, { "content-type": "application/json" });
  const chunk = Buffer.alloc(64 * 1024, 0x20);
  let remaining = 17 * 1024 * 1024;
  const pump = (): void => {
    if (response.destroyed) return;
    while (remaining > 0) {
      const size = Math.min(chunk.length, remaining);
      remaining -= size;
      if (!response.write(chunk.subarray(0, size))) {
        response.once("drain", pump);
        return;
      }
    }
    response.end();
  };
  response.on("error", () => undefined);
  pump();
};

export const startFakePeer = async (initial: Partial<PeerState> = {}): Promise<FakePeer> => {
  const state: PeerState = {
    serverId: PEER_SERVER_ID,
    revision: "rev-1",
    tracks: [],
    pageSize: null,
    mode: "ok",
    importFailure: null,
    reviseOnCursor: null,
    forcedCursor: null,
    coverId: null,
    coverBytes: PNG_BYTES,
    coverMime: "image/png",
    ...initial,
  };
  const requests: Array<{
    readonly path: string;
    readonly query: string;
    readonly authorization: string | null;
  }> = [];
  let redirectHits = 0;
  let port = 0;
  let listening = false;

  const handle = (incoming: IncomingMessage, outgoing: ServerResponse): void => {
    outgoing.on("error", () => undefined);
    const url = new URL(incoming.url ?? "/", "http://peer.invalid");
    if (url.pathname === "/redirected") {
      redirectHits += 1;
      sendJson(outgoing, 200, {
        serverId: state.serverId,
        revision: state.revision,
        items: [],
        nextCursor: null,
      });
      return;
    }
    requests.push({
      path: url.pathname,
      query: url.search,
      authorization: incoming.headers.authorization ?? null,
    });
    if (url.pathname.startsWith("/api/v1/federation/covers/")) {
      const coverId = decodeURIComponent(url.pathname.slice("/api/v1/federation/covers/".length));
      if (state.coverId !== null && coverId === state.coverId) {
        outgoing.writeHead(200, { "content-type": state.coverMime });
        outgoing.end(Buffer.from(state.coverBytes));
        return;
      }
      sendJson(outgoing, 404, { code: "cover_not_found" });
      return;
    }
    if (url.pathname !== "/api/v1/federation/catalog") {
      sendJson(outgoing, 404, { code: "not_found" });
      return;
    }
    if (state.mode === "unauthorized") {
      sendJson(outgoing, 401, { code: "invalid_federation_token" });
      return;
    }
    if (state.mode === "redirect") {
      outgoing.writeHead(302, { location: "/redirected" });
      outgoing.end();
      return;
    }
    if (state.mode === "invalid") {
      sendJson(outgoing, 200, { nope: true });
      return;
    }
    const limit = Number(url.searchParams.get("limit") ?? "500");
    const cursor = url.searchParams.get("cursor");
    if (limit !== 0 && state.importFailure === "invalid") {
      sendJson(outgoing, 200, { invalid: true });
      return;
    }
    if (limit !== 0 && state.importFailure === "silent") return;
    if (limit !== 0 && state.importFailure === "oversize") {
      writeOversized(outgoing);
      return;
    }
    if (limit === 0) {
      sendJson(outgoing, 200, {
        serverId: state.serverId,
        revision: state.revision,
        items: [],
        nextCursor: null,
      });
      return;
    }
    const pageSize = state.pageSize ?? 500;
    const size = Math.min(limit, pageSize);
    const start = cursor === null ? 0 : state.tracks.findIndex((track) => track.id === cursor) + 1;
    const items = state.tracks.slice(start, start + size);
    const end = start + items.length;
    const nextCursor = end < state.tracks.length ? (items[items.length - 1]?.id ?? null) : null;
    const revision =
      cursor !== null && state.reviseOnCursor !== null ? state.reviseOnCursor : state.revision;
    sendJson(outgoing, 200, {
      serverId: state.serverId,
      revision,
      items,
      nextCursor: state.forcedCursor ?? nextCursor,
    });
  };

  const server = createServer((incoming, outgoing) => {
    incoming.on("error", () => undefined);
    incoming.on("end", () => handle(incoming, outgoing));
    incoming.resume();
  });

  const start = async (): Promise<void> => {
    if (listening) return;
    port = await listenOn(server, port);
    listening = true;
  };

  const stop = async (): Promise<void> => {
    if (!listening) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
    listening = false;
  };

  await start();
  return {
    state,
    requests,
    url: () => `http://127.0.0.1:${port}`,
    start,
    stop,
    redirectHits: () => redirectHits,
  };
};

export const createTestApp = async (): Promise<TestApp> => {
  const root = await mkdtemp(join(tmpdir(), `sonar-federation-${randomUUID()}-`));
  const filename = join(root, "sonar.db");
  const inboxDir = join(root, "inbox");
  const libraryDir = join(root, "library");
  const cacheDir = join(root, "cache");
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: SECRET,
    config: { inboxDir, libraryDir, cacheDir },
  });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const body = await readJson(setup);
  return {
    handle: web.handler,
    dispose: web.dispose,
    filename,
    root,
    inboxDir,
    libraryDir,
    cacheDir,
    cookie: sessionCookie(setup),
    csrf: csrfOf(body),
  };
};

export const runDb = <A, E>(filename: string, effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.runPromise(Effect.provide(effect, databaseLayer({ filename })));

export interface DbTrack {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly source_path: string | null;
  readonly content_hash: string | null;
  readonly missing: number;
  readonly isrc: string | null;
  readonly mbid: string | null;
  readonly album_id: string | null;
}

export const dbTracks = (filename: string) =>
  runDb(
    filename,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* sql<DbTrack>`
        SELECT id, title, path, source_path, content_hash, missing, isrc, mbid, album_id
        FROM tracks ORDER BY added_at, id`;
    }),
  );

export const waitUntil = async (
  predicate: () => Promise<boolean>,
  label: string,
): Promise<void> => {
  const deadline = Date.now() + 5_000;
  for (;;) {
    if (await predicate()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

export const waitForPeer = async (
  app: TestApp,
  peerId: string,
  predicate: (peer: Record<string, unknown>) => boolean,
  label: string,
): Promise<Record<string, unknown>> => {
  let found: Record<string, unknown> | undefined;
  await waitUntil(async () => {
    const response = await app.handle(request("GET", "/api/v1/federation", { cookie: app.cookie }));
    if (response.status !== 200) return false;
    const body = await readJson(response);
    const peer = asRecordArray(body["peers"]).find((item) => item["id"] === peerId);
    if (peer === undefined || !predicate(peer)) return false;
    found = peer;
    return true;
  }, label);
  if (found === undefined) throw new Error(`missing peer ${peerId}`);
  return found;
};

export const makeAudioFile = (
  path: string,
  title: string,
  credits: { readonly artist: string; readonly album: string } = {
    artist: "Local Artist",
    album: "Local Album",
  },
) =>
  new Promise<void>((resolve, reject) => {
    execFile(
      "ffmpeg",
      [
        "-v",
        "quiet",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=0.2",
        "-metadata",
        `title=${title}`,
        "-metadata",
        `artist=${credits.artist}`,
        "-metadata",
        `album=${credits.album}`,
        "-metadata",
        `album_artist=${credits.artist}`,
        "-y",
        path,
      ],
      (error) => {
        if (error) reject(error);
        else resolve();
      },
    );
  });

export const runScan = (app: TestApp) =>
  Effect.runPromise(
    Effect.provide(
      scanLibrary(),
      Layer.mergeAll(
        databaseLayer({ filename: app.filename }),
        serverConfigLayer({
          inboxDir: app.inboxDir,
          libraryDir: app.libraryDir,
          cacheDir: app.cacheDir,
        }),
        NodeFileSystem.layer,
      ),
    ),
  );
