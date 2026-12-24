import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { NodeHttpPlatform, NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { SqlClient } from "effect/sql";
import { describe, expect, test } from "vitest";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { libraryStats } from "../library/read.ts";
import {
  countMissingTracksBetween,
  countTracksWithoutLoudness,
  listTracksWithoutLoudness,
} from "../repositories/library.ts";
import { encryptSecret } from "../scrobble/crypto.ts";
import { withAppServices } from "./app.ts";
import { readJsonObject, sessionCookie } from "./test-helpers.ts";

const SECRET = "test-secret";
const PEER_TOKEN = "peer-token-secret-value";
const PEER_ETAG = '"peer-etag-v1"';
const PEER_ID = "00000000-0000-7000-8000-0000000000f0";
const REMOTE_ID = "00000000-0000-7000-8000-00000000a001";
const TRACK_ID = "00000000-0000-7000-8000-0000000001a0";
const AUDIO_SIZE = 8192;
const AUDIO = Uint8Array.from({ length: AUDIO_SIZE }, (_, index) => (index * 7 + 13) % 251);
const OWNER_PASSWORD = "correct horse";

type PeerMode =
  | "audio"
  | "gzip"
  | "unauthorized"
  | "redirect"
  | "html"
  | "error500"
  | "hold"
  | "holdNoBody";

interface PeerRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage["headers"];
}

interface PeerOptions {
  readonly mode?: PeerMode;
  readonly redirectTarget?: string;
}

interface Peer {
  readonly url: string;
  readonly requests: ReadonlyArray<PeerRequest>;
  readonly waitForClosed: (timeoutMs?: number) => Promise<void>;
  readonly stop: () => Promise<void>;
}

const listenUrl = (server: Server): Promise<string> =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });

const closeServer = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });

const contentTypeFor = (format: string | null): string => {
  if (format === "aac") return "audio/mp4";
  if (format === "opus") return "audio/ogg";
  return "audio/flac";
};

const startPeer = async (options: PeerOptions = {}): Promise<Peer> => {
  const requests: Array<PeerRequest> = [];
  const closeWaiters: Array<() => void> = [];
  let closeCount = 0;
  const notifyClosed = (): void => {
    closeCount += 1;
    for (const waiter of closeWaiters.splice(0)) waiter();
  };
  const mode = options.mode ?? "audio";
  const server = createServer((incoming, outgoing) => {
    const url = incoming.url ?? "";
    requests.push({ method: incoming.method ?? "", url, headers: incoming.headers });
    outgoing.on("close", notifyClosed);

    if (incoming.headers.authorization !== `Bearer ${PEER_TOKEN}` && mode !== "unauthorized") {
      outgoing.writeHead(401, { "content-type": "application/json" });
      outgoing.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (mode === "unauthorized") {
      outgoing.writeHead(401, { "content-type": "application/json" });
      outgoing.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (mode === "redirect") {
      outgoing.writeHead(302, {
        location: options.redirectTarget ?? "http://127.0.0.1:1/",
        "content-type": "text/plain",
      });
      outgoing.end("redirect");
      return;
    }
    if (mode === "html") {
      outgoing.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "content-length": String(AUDIO_SIZE),
      });
      outgoing.end("<html>not audio</html>");
      return;
    }
    if (mode === "gzip") {
      const compressed = gzipSync(AUDIO);
      outgoing.writeHead(200, {
        "content-type": "audio/flac",
        "content-encoding": "gzip",
        "content-length": String(compressed.byteLength),
      });
      outgoing.end(compressed);
      return;
    }
    if (mode === "error500") {
      outgoing.writeHead(500, { "content-type": "text/plain" });
      outgoing.end("peer failure");
      return;
    }
    if (!url.startsWith("/api/v1/federation/stream/")) {
      outgoing.writeHead(404, { "content-type": "application/json" });
      outgoing.end("{}");
      return;
    }

    const parsed = new URL(url, "http://peer.local");
    const format = parsed.searchParams.get("format");
    const baseHeaders: Record<string, string> = {
      "content-type": contentTypeFor(format),
      "accept-ranges": "bytes",
      etag: PEER_ETAG,
      "cache-control": "public, max-age=31536000",
      "x-peer-secret": "must-not-forward",
      "set-cookie": "peer_cookie=must-not-forward",
    };

    if (incoming.headers["if-none-match"] === PEER_ETAG) {
      outgoing.writeHead(304, baseHeaders);
      outgoing.end();
      return;
    }

    const range = incoming.headers.range;
    const match = range === undefined ? null : /^bytes=(\d+)-(\d*)$/.exec(range);
    if (match !== null) {
      const start = Number(match[1]);
      const end = match[2] === "" || match[2] === undefined ? AUDIO_SIZE - 1 : Number(match[2]);
      if (start >= AUDIO_SIZE || start > end) {
        outgoing.writeHead(416, {
          ...baseHeaders,
          "content-range": `bytes */${AUDIO_SIZE}`,
        });
        outgoing.end();
        return;
      }
      const boundedEnd = Math.min(end, AUDIO_SIZE - 1);
      const body = AUDIO.slice(start, boundedEnd + 1);
      outgoing.writeHead(206, {
        ...baseHeaders,
        "content-range": `bytes ${start}-${boundedEnd}/${AUDIO_SIZE}`,
        "content-length": String(body.byteLength),
      });
      outgoing.end(body);
      return;
    }

    const headers = { ...baseHeaders, "content-length": String(AUDIO_SIZE) };
    if (mode === "hold" || mode === "holdNoBody") {
      outgoing.writeHead(200, headers);
      if (mode === "hold") {
        outgoing.write(AUDIO.slice(0, 1024));
      } else {
        outgoing.flushHeaders();
      }
      return;
    }
    outgoing.writeHead(200, headers);
    outgoing.end(AUDIO);
  });
  const url = await listenUrl(server);
  let stopped = false;
  return {
    url,
    requests,
    waitForClosed: (timeoutMs = 3000) => {
      if (closeCount > 0) return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("peer connection stayed open")), timeoutMs);
        closeWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
    stop: async () => {
      if (stopped) return;
      stopped = true;
      await closeServer(server);
    },
  };
};

const startCapture = async () => {
  const requests: Array<PeerRequest> = [];
  const server = createServer((incoming, outgoing) => {
    requests.push({
      method: incoming.method ?? "",
      url: incoming.url ?? "",
      headers: incoming.headers,
    });
    outgoing.writeHead(200, { "content-type": "audio/flac" });
    outgoing.end(AUDIO);
  });
  const url = await listenUrl(server);
  return { url, requests, stop: () => closeServer(server) };
};

const withServer = (
  input: { readonly filename: string; readonly config: Partial<ServerConfigShape> },
  use: (base: string) => Promise<void>,
): Promise<void> => {
  const served = HttpRouter.serve(
    withAppServices({
      filename: input.filename,
      secret: SECRET,
      config: input.config,
    }),
  ).pipe(
    Layer.provideMerge(NodeHttpServer.layer(() => createServer(), { port: 0, host: "127.0.0.1" })),
    Layer.provide(NodeHttpPlatform.layer),
    Layer.provide(HttpRouter.disableLogger),
  );
  return Effect.runPromise(
    HttpServer.addressFormattedWith((base) => Effect.promise(() => use(base))).pipe(
      Effect.provide(served),
    ),
  );
};

const setupOwner = async (base: string): Promise<string> => {
  const response = await fetch(`${base}/api/v1/auth/setup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "owner", password: OWNER_PASSWORD }),
  });
  expect(response.status).toBe(201);
  return sessionCookie(response);
};

const seedFederation = async (input: {
  readonly filename: string;
  readonly peerUrl: string;
  readonly tokenEnc: string | null;
}) => {
  await Effect.runPromise(
    runMigrations.pipe(Effect.provide(databaseLayer({ filename: input.filename }))),
  );
  await Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const at = "2026-01-01T00:00:00Z";
        yield* sql`INSERT INTO federation_peers
          (id, server_id, name, url, token_enc, status, created_at, updated_at)
          VALUES (${PEER_ID}, 'peer-server', 'PC', ${input.peerUrl}, ${input.tokenEnc}, 'online', ${at}, ${at})`;
        yield* sql`INSERT INTO tracks
          (id, title, duration_ms, path, format, content_hash, bit_rate, size_bytes, added_at, updated_at)
          VALUES (${TRACK_ID}, 'Remote Track', 1000, ${`sonar-peer://${PEER_ID}/${REMOTE_ID}`}, 'flac', 'remote-hash', 900000, ${AUDIO_SIZE}, ${at}, ${at})`;
        yield* sql`INSERT INTO federation_tracks (track_id, peer_id, remote_id, listed)
          VALUES (${TRACK_ID}, ${PEER_ID}, ${REMOTE_ID}, 1)`;
      }),
      databaseLayer({ filename: input.filename }),
    ),
  );
};

interface ScenarioContext {
  readonly base: string;
  readonly cookie: string;
  readonly peer: Peer;
  readonly filename: string;
}

const scenario = async (input: {
  readonly peer?: PeerOptions;
  readonly tokenEnc?: string | null;
  readonly run: (context: ScenarioContext) => Promise<void>;
}) => {
  const directory = join(tmpdir(), `sonar-federation-${randomUUID()}`);
  const filename = join(directory, "sonar.db");
  const libraryDir = join(directory, "library");
  const inboxDir = join(directory, "inbox");
  const cacheDir = join(directory, "cache");
  await mkdir(libraryDir, { recursive: true });
  await mkdir(inboxDir, { recursive: true });
  await mkdir(cacheDir, { recursive: true });
  const peer = await startPeer(input.peer);
  const tokenEnc =
    input.tokenEnc === undefined ? encryptSecret(SECRET, PEER_TOKEN) : input.tokenEnc;
  try {
    await seedFederation({ filename, peerUrl: peer.url, tokenEnc });
    await withServer(
      {
        filename,
        config: {
          libraryDir,
          inboxDir,
          cacheDir,
          lyricsOffline: true,
          scrobbleOffline: true,
        },
      },
      async (base) => {
        const cookie = await setupOwner(base);
        await input.run({ base, cookie, peer, filename });
      },
    );
  } finally {
    await peer.stop();
    await rm(directory, { recursive: true, force: true });
  }
};

const lastRequest = (peer: Peer): PeerRequest => {
  const request = peer.requests.at(-1);
  if (request === undefined) throw new Error("peer received no request");
  return request;
};

const expectProblem = async (response: Response, status: number, code: string): Promise<string> => {
  const text = await response.clone().text();
  expect(response.status).toBe(status);
  const body = await readJsonObject(response);
  expect(body["code"]).toBe(code);
  return text;
};

const expectAudio = async (response: Response, expected: Uint8Array): Promise<void> => {
  const received = new Uint8Array(await response.arrayBuffer());
  expect(Buffer.from(received).equals(Buffer.from(expected))).toBe(true);
};

const expectNoLeak = (input: {
  readonly text: string;
  readonly response: Response;
  readonly peerUrl: string;
}): void => {
  const host = new URL(input.peerUrl).host;
  const headers = [...input.response.headers.entries()]
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");
  for (const haystack of [input.text, headers]) {
    expect(haystack).not.toContain(PEER_TOKEN);
    expect(haystack).not.toContain(input.peerUrl);
    expect(haystack).not.toContain(host);
  }
};

describe("federation audio relay", () => {
  test("relays a full stream and copies only allowed headers", async () => {
    await scenario({
      run: async ({ base, cookie, peer }) => {
        const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie },
        });
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("audio/flac");
        expect(response.headers.get("content-length")).toBe(String(AUDIO_SIZE));
        expect(response.headers.get("accept-ranges")).toBe("bytes");
        expect(response.headers.get("etag")).toBe(PEER_ETAG);
        expect(response.headers.get("cache-control")).toBe("private, max-age=0, must-revalidate");
        expect(response.headers.get("x-peer-secret")).toBeNull();
        expect(response.headers.get("set-cookie")).toBeNull();
        await expectAudio(response, AUDIO);
        const peerRequest = lastRequest(peer);
        expect(peerRequest.headers.authorization).toBe(`Bearer ${PEER_TOKEN}`);
        expect(peerRequest.headers.cookie).toBeUndefined();
      },
    });
  });

  test("relays a byte range as 206 and an unsatisfiable range as 416", async () => {
    await scenario({
      run: async ({ base, cookie, peer }) => {
        const partial = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie, range: "bytes=100-199" },
        });
        expect(partial.status).toBe(206);
        expect(partial.headers.get("content-range")).toBe(`bytes 100-199/${AUDIO_SIZE}`);
        expect(partial.headers.get("content-length")).toBe("100");
        await expectAudio(partial, AUDIO.slice(100, 200));
        expect(lastRequest(peer).headers.range).toBe("bytes=100-199");

        const invalid = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie, range: `bytes=${AUDIO_SIZE + 10}-` },
        });
        expect(invalid.status).toBe(416);
        expect(invalid.headers.get("content-range")).toBe(`bytes */${AUDIO_SIZE}`);
        expect((await invalid.arrayBuffer()).byteLength).toBe(0);
        expect(lastRequest(peer).headers.range).toBe(`bytes=${AUDIO_SIZE + 10}-`);
      },
    });
  });

  test("relays 304 from the peer when If-None-Match matches", async () => {
    await scenario({
      run: async ({ base, cookie, peer }) => {
        const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie, "if-none-match": PEER_ETAG },
        });
        expect(response.status).toBe(304);
        expect(response.headers.get("etag")).toBe(PEER_ETAG);
        expect((await response.arrayBuffer()).byteLength).toBe(0);
        expect(lastRequest(peer).headers["if-none-match"]).toBe(PEER_ETAG);
      },
    });
  });

  test("forwards format and maxBitrate and drops unrelated query parameters", async () => {
    await scenario({
      run: async ({ base, cookie, peer }) => {
        const response = await fetch(
          `${base}/api/v1/stream/${TRACK_ID}?format=aac&maxBitrate=128&timeOffset=42&unrelated=leak`,
          { headers: { cookie } },
        );
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("audio/mp4");
        await expectAudio(response, AUDIO);
        const query = new URL(lastRequest(peer).url, "http://peer.local").searchParams;
        expect(query.get("format")).toBe("aac");
        expect(query.get("maxBitrate")).toBe("128");
        expect(query.get("timeOffset")).toBe("42");
        expect(query.get("unrelated")).toBeNull();
      },
    });
  });

  test("answers HEAD with headers and no body", async () => {
    await scenario({
      peer: { mode: "holdNoBody" },
      run: async ({ base, cookie, peer }) => {
        const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          method: "HEAD",
          headers: { cookie },
        });
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("audio/flac");
        expect(response.headers.get("content-length")).toBe(String(AUDIO_SIZE));
        expect(response.headers.get("etag")).toBe(PEER_ETAG);
        expect((await response.arrayBuffer()).byteLength).toBe(0);
        await peer.waitForClosed();
        expect(lastRequest(peer).method).toBe("GET");
      },
    });
  });

  test("downloads with a locally built attachment filename", async () => {
    await scenario({
      run: async ({ base, cookie, peer }) => {
        const response = await fetch(`${base}/api/v1/download/${TRACK_ID}`, {
          headers: { cookie },
        });
        expect(response.status).toBe(200);
        expect(response.headers.get("content-disposition")).toBe(
          `attachment; filename="${TRACK_ID}.flac"`,
        );
        await expectAudio(response, AUDIO);
        const query = new URL(lastRequest(peer).url, "http://peer.local").searchParams;
        expect(query.get("format")).toBeNull();
        expect(query.get("maxBitrate")).toBeNull();
      },
    });
  });

  test("serves Subsonic stream and download from the peer without credentials", async () => {
    await scenario({
      run: async ({ base, cookie, peer }) => {
        const auth = `u=owner&p=${encodeURIComponent(OWNER_PASSWORD)}`;
        const streamResponse = await fetch(`${base}/rest/stream?id=${TRACK_ID}&${auth}`, {
          headers: { cookie },
        });
        expect(streamResponse.status).toBe(200);
        await expectAudio(streamResponse, AUDIO);
        const streamPeer = lastRequest(peer);
        const streamQuery = new URL(streamPeer.url, "http://peer.local").searchParams;
        expect(streamPeer.headers.cookie).toBeUndefined();
        expect(streamPeer.headers.authorization).toBe(`Bearer ${PEER_TOKEN}`);
        expect(streamQuery.get("u")).toBeNull();
        expect(streamQuery.get("p")).toBeNull();
        expect(streamQuery.get("format")).toBeNull();

        const transcoded = await fetch(
          `${base}/rest/stream?id=${TRACK_ID}&${auth}&format=opus&maxBitRate=128&timeOffset=42`,
          { headers: { cookie } },
        );
        expect(transcoded.status).toBe(200);
        expect(transcoded.headers.get("content-type")).toBe("audio/ogg");
        await expectAudio(transcoded, AUDIO);
        const transcodedQuery = new URL(lastRequest(peer).url, "http://peer.local").searchParams;
        expect(transcodedQuery.get("format")).toBe("opus");
        expect(transcodedQuery.get("maxBitrate")).toBe("128");
        expect(transcodedQuery.get("timeOffset")).toBe("42");

        const downloadResponse = await fetch(`${base}/rest/download?id=${TRACK_ID}&${auth}`, {
          headers: { cookie },
        });
        expect(downloadResponse.status).toBe(200);
        expect(downloadResponse.headers.get("content-disposition")).toBe(
          `attachment; filename="${TRACK_ID}.flac"`,
        );
        await expectAudio(downloadResponse, AUDIO);
        const downloadPeer = lastRequest(peer);
        const downloadQuery = new URL(downloadPeer.url, "http://peer.local").searchParams;
        expect(downloadPeer.headers.cookie).toBeUndefined();
        expect(downloadQuery.get("u")).toBeNull();
        expect(downloadQuery.get("p")).toBeNull();
      },
    });
  });

  test("rejects a missing session with 401 before contacting the peer", async () => {
    await scenario({
      run: async ({ base, peer }) => {
        const cases = [
          { method: "GET", path: `/api/v1/stream/${TRACK_ID}` },
          { method: "HEAD", path: `/api/v1/stream/${TRACK_ID}` },
          { method: "GET", path: `/api/v1/download/${TRACK_ID}` },
        ];
        for (const entry of cases) {
          const response = await fetch(`${base}${entry.path}`, { method: entry.method });
          expect(response.status).toBe(401);
          if (entry.method === "HEAD") {
            await response.arrayBuffer();
          } else {
            const body = await readJsonObject(response);
            expect(body["code"]).toBe("unauthenticated");
          }
        }
        expect(peer.requests).toHaveLength(0);
      },
    });
  });

  test("returns 503 peer_unavailable when the peer is stopped", async () => {
    await scenario({
      run: async ({ base, cookie, peer }) => {
        const peerUrl = peer.url;
        await peer.stop();
        const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie },
        });
        const text = await expectProblem(response, 503, "peer_unavailable");
        expectNoLeak({ text, response, peerUrl });
      },
    });
  });

  test("returns 503 peer_unavailable when the peer refuses the token", async () => {
    await scenario({
      peer: { mode: "unauthorized" },
      run: async ({ base, cookie, peer }) => {
        const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie },
        });
        const text = await expectProblem(response, 503, "peer_unavailable");
        expectNoLeak({ text, response, peerUrl: peer.url });
        expect(peer.requests).toHaveLength(1);
      },
    });
  });

  test("returns 503 peer_unavailable when the peer has no token without contacting it", async () => {
    await scenario({
      tokenEnc: null,
      run: async ({ base, cookie, peer }) => {
        const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie },
        });
        const text = await expectProblem(response, 503, "peer_unavailable");
        expectNoLeak({ text, response, peerUrl: peer.url });
        expect(peer.requests).toHaveLength(0);
      },
    });
  });

  test("returns 503 peer_unavailable when the peer answers 500", async () => {
    await scenario({
      peer: { mode: "error500" },
      run: async ({ base, cookie, peer }) => {
        const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie },
        });
        const text = await expectProblem(response, 503, "peer_unavailable");
        expectNoLeak({ text, response, peerUrl: peer.url });
      },
    });
  });

  test("does not follow redirects and never sends the token to the redirect target", async () => {
    const target = await startCapture();
    try {
      await scenario({
        peer: { mode: "redirect", redirectTarget: target.url },
        run: async ({ base, cookie, peer }) => {
          const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
            headers: { cookie },
          });
          const text = await expectProblem(response, 503, "peer_unavailable");
          expectNoLeak({ text, response, peerUrl: peer.url });
          expect(target.requests).toHaveLength(0);
          expect(response.headers.get("location")).toBeNull();
        },
      });
    } finally {
      await target.stop();
    }
  });

  test("refuses a non-audio Content-Type from the peer", async () => {
    await scenario({
      peer: { mode: "html" },
      run: async ({ base, cookie, peer }) => {
        const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie },
        });
        const text = await expectProblem(response, 503, "peer_unavailable");
        expectNoLeak({ text, response, peerUrl: peer.url });
        expect(text).not.toContain("not audio");
      },
    });
  });

  test("refuses a compressed body, whose length would not match what is relayed", async () => {
    await scenario({
      peer: { mode: "gzip" },
      run: async ({ base, cookie }) => {
        for (const method of ["GET", "HEAD"]) {
          const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
            method,
            headers: { cookie },
          });
          expect(response.status).toBe(503);
          await response.arrayBuffer();
        }
      },
    });
  });

  test("tells a Subsonic client that the peer is unavailable", async () => {
    await scenario({
      run: async ({ base, peer }) => {
        await peer.stop();
        const response = await fetch(
          `${base}/rest/stream?id=${TRACK_ID}&f=json&u=owner&p=${encodeURIComponent(OWNER_PASSWORD)}`,
        );
        expect(await readJsonObject(response)).toMatchObject({
          "subsonic-response": {
            status: "failed",
            error: { message: "The server hosting this track is unavailable" },
          },
        });
      },
    });
  });

  test("accepts only a decimal maxBitrate", async () => {
    await scenario({
      run: async ({ base, cookie, peer }) => {
        for (const bitrate of ["0x80", "1e2", "128.0"]) {
          const response = await fetch(
            `${base}/api/v1/stream/${TRACK_ID}?format=aac&maxBitrate=${bitrate}`,
            { headers: { cookie } },
          );
          await expectProblem(response, 422, "invalid_format");
        }
        expect(peer.requests).toHaveLength(0);
      },
    });
  });

  test("accepts only whole seconds as timeOffset", async () => {
    await scenario({
      run: async ({ base, cookie, peer }) => {
        for (const offset of ["-1", "1.5", "0x10", ""]) {
          const response = await fetch(
            `${base}/api/v1/stream/${TRACK_ID}?format=aac&timeOffset=${offset}`,
            { headers: { cookie } },
          );
          await expectProblem(response, 422, "invalid_format");
        }
        expect(peer.requests).toHaveLength(0);
      },
    });
  });

  test("aborts the peer request when the client disconnects", async () => {
    await scenario({
      peer: { mode: "hold" },
      run: async ({ base, cookie, peer }) => {
        const controller = new AbortController();
        const response = await fetch(`${base}/api/v1/stream/${TRACK_ID}`, {
          headers: { cookie },
          signal: controller.signal,
        });
        expect(response.status).toBe(200);
        const body = response.body;
        if (body === null) throw new Error("missing response body");
        const reader = body.getReader();
        const first = await reader.read();
        expect(first.done).toBe(false);
        controller.abort();
        await reader.cancel().catch(() => undefined);
        await peer.waitForClosed();
        expect(lastRequest(peer).method).toBe("GET");
      },
    });
  });
});

describe("federation local-job exclusions", () => {
  test("excludes imported tracks from loudness, missing statistics and folder counts", async () => {
    const filename = join(tmpdir(), `sonar-federation-exclusions-${randomUUID()}.db`);
    const at = "2026-01-01T00:00:00Z";
    const importedPending = "00000000-0000-7000-8000-000000000201";
    const localPending = "00000000-0000-7000-8000-000000000202";
    const localMissing = "00000000-0000-7000-8000-000000000203";
    const importedMissing = "00000000-0000-7000-8000-000000000204";
    try {
      const result = await Effect.runPromise(
        Effect.provide(
          Effect.gen(function* () {
            yield* runMigrations;
            const sql = yield* SqlClient.SqlClient;
            yield* sql`INSERT INTO federation_peers
              (id, server_id, name, url, token_enc, status, created_at, updated_at)
              VALUES (${PEER_ID}, 'peer-server', 'PC', 'http://127.0.0.1:9', NULL, 'online', ${at}, ${at})`;
            yield* sql`INSERT INTO tracks
              (id, title, duration_ms, path, format, missing, added_at, updated_at) VALUES
              (${importedPending}, 'Imported pending', 1000, ${`sonar-peer://${PEER_ID}/remote-1`}, 'flac', 0, ${at}, ${at}),
              (${localPending}, 'Local pending', 1000, '/library/pending.flac', 'flac', 0, ${at}, ${at}),
              (${localMissing}, 'Local missing', 1000, '/library/missing.flac', 'flac', 1, ${at}, ${at}),
              (${importedMissing}, 'Imported missing', 1000, ${`sonar-peer://${PEER_ID}/remote-2`}, 'flac', 1, ${at}, ${at})`;
            yield* sql`INSERT INTO federation_tracks (track_id, peer_id, remote_id, listed)
              VALUES (${importedPending}, ${PEER_ID}, 'remote-1', 1),
                (${importedMissing}, ${PEER_ID}, 'remote-2', 1)`;
            const pendingCount = yield* countTracksWithoutLoudness;
            const pendingIds = (yield* listTracksWithoutLoudness({
              after: "",
              limit: 100,
            })).map((track) => track.id);
            const stats = yield* libraryStats("owner");
            const folderMissing = yield* countMissingTracksBetween({
              from: "",
              before: "\uffff",
            });
            return { pendingCount, pendingIds, stats, folderMissing };
          }),
          databaseLayer({ filename }),
        ),
      );
      expect(result.pendingCount).toBe(1);
      expect(result.pendingIds).toEqual([localPending]);
      expect(result.stats.missingTracks).toBe(1);
      expect(result.folderMissing).toBe(1);
    } finally {
      for (const suffix of ["", "-wal", "-shm"]) await rm(`${filename}${suffix}`, { force: true });
    }
  });
});
