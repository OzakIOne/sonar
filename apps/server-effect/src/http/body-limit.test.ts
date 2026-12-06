import { randomUUID } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeHttpPlatform, NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { IpNetwork } from "effect/net";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { withAppServices } from "./app.ts";

const loopback = IpNetwork.fromStringUnsafe("127.0.0.1/32");

const ProblemSchema = Schema.Struct({
  status: Schema.Number,
  code: Schema.String,
  detail: Schema.String,
});

const SubsonicJsonFailureSchema = Schema.Struct({
  "subsonic-response": Schema.Struct({
    status: Schema.Literal("failed"),
    error: Schema.Struct({
      code: Schema.Number,
      message: Schema.String,
    }),
  }),
});

interface RawHttpResponse {
  readonly status: number;
  readonly contentType: string;
  readonly body: string;
  readonly setCookies: ReadonlyArray<string>;
}

const sendRawRequest = (input: {
  readonly base: string;
  readonly method: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly chunks: ReadonlyArray<string>;
  readonly chunked?: boolean;
}) =>
  Effect.promise(
    () =>
      new Promise<RawHttpResponse>((resolve, reject) => {
        const target = new URL(input.base);
        const totalBytes = input.chunks.reduce(
          (sum, chunk) => sum + Buffer.byteLength(chunk, "utf8"),
          0,
        );
        const headers: Record<string, string> = {
          ...input.headers,
          ...(input.chunked === true
            ? { "transfer-encoding": "chunked" }
            : { "content-length": String(totalBytes) }),
        };
        const outgoing = httpRequest(
          {
            hostname: target.hostname,
            port: target.port,
            method: input.method,
            path: input.path,
            headers,
          },
          (incoming) => {
            const parts: Array<Buffer> = [];
            incoming.on("data", (chunk: Buffer) => parts.push(chunk));
            incoming.on("end", () =>
              resolve({
                status: incoming.statusCode ?? 0,
                contentType: String(incoming.headers["content-type"] ?? ""),
                body: Buffer.concat(parts).toString("utf8"),
                setCookies: incoming.headers["set-cookie"] ?? [],
              }),
            );
          },
        );
        outgoing.on("error", (error) => {
          const code = "code" in error ? error.code : undefined;
          if (code === "EPIPE" || code === "ECONNRESET") return;
          reject(error);
        });
        for (const chunk of input.chunks) {
          if (outgoing.destroyed) break;
          outgoing.write(chunk);
        }
        outgoing.end();
      }),
  );

describe("HTTP request body size limit", () => {
  let filename = "";
  let importDir = "";

  beforeEach(async () => {
    const id = randomUUID();
    filename = join(tmpdir(), `sonar-body-limit-${id}.db`);
    importDir = join(tmpdir(), `sonar-body-limit-imports-${id}`);
    await mkdir(importDir, { recursive: true });
    await Effect.runPromise(runMigrations.pipe(Effect.provide(databaseLayer({ filename }))));
  });

  afterEach(async () => {
    for (const suffix of ["", "-wal", "-shm"]) await rm(`${filename}${suffix}`, { force: true });
    await rm(importDir, { recursive: true, force: true });
  });

  const withServer = <A>(
    config: Partial<ServerConfigShape>,
    use: (base: string) => Effect.Effect<A>,
  ): Promise<A> => {
    const served = HttpRouter.serve(
      withAppServices({ filename, secret: "test-secret", config: { importDir, ...config } }),
    ).pipe(
      Layer.provideMerge(
        NodeHttpServer.layer(() => createServer(), { port: 0, host: "127.0.0.1" }),
      ),
      Layer.provide(NodeHttpPlatform.layer),
      Layer.provide(HttpRouter.disableLogger),
    );
    return Effect.runPromise(HttpServer.addressFormattedWith(use).pipe(Effect.provide(served)));
  };

  const countUsers = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql<{ readonly total: number }>`SELECT COUNT(*) AS total FROM users`;
        return rows[0]?.total ?? 0;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );

  test("rejects oversize JSON with Content-Length as 413 problem+json without handler side effect", async () => {
    const payload = JSON.stringify({
      username: "owner",
      password: "a".repeat(200),
      displayName: "Owner",
    });
    const response = await withServer({ maxBodyBytes: 128 }, (base) =>
      sendRawRequest({
        base,
        method: "POST",
        path: "/api/v1/auth/setup",
        headers: { "content-type": "application/json" },
        chunks: [payload],
      }),
    );

    expect(response.status).toBe(413);
    expect(response.contentType).toContain("application/problem+json");
    const problem = Schema.decodeUnknownSync(ProblemSchema)(JSON.parse(response.body));
    expect(problem.status).toBe(413);
    expect(problem.code).toBe("payload_too_large");
    expect(await countUsers()).toBe(0);
  });

  test("rejects oversize chunked JSON without handler side effect", async () => {
    const response = await withServer({ maxBodyBytes: 128 }, (base) =>
      sendRawRequest({
        base,
        method: "POST",
        path: "/api/v1/auth/setup",
        headers: { "content-type": "application/json" },
        chunked: true,
        chunks: ['{"username":"owner","password":"', "x".repeat(96), "y".repeat(96), '"}'],
      }),
    );

    expect(response.status).toBe(413);
    expect(response.contentType).toContain("application/problem+json");
    const problem = Schema.decodeUnknownSync(ProblemSchema)(JSON.parse(response.body));
    expect(problem.code).toBe("payload_too_large");
    expect(await countUsers()).toBe(0);
  });

  test("returns a Subsonic error envelope with HTTP 413 on /rest", async () => {
    const oversized = `v=1.16.1&c=test&p=${"a".repeat(256)}`;
    const [xmlResponse, jsonResponse] = await withServer({ maxBodyBytes: 128 }, (base) =>
      Effect.all([
        sendRawRequest({
          base,
          method: "POST",
          path: "/rest/ping.view",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          chunks: [oversized],
        }),
        sendRawRequest({
          base,
          method: "POST",
          path: "/rest/ping.view?f=json",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          chunks: [oversized],
        }),
      ]),
    );

    expect(xmlResponse.status).toBe(413);
    expect(xmlResponse.contentType).toContain("application/xml");
    expect(xmlResponse.body).toContain('status="failed"');
    expect(xmlResponse.body).toContain('code="0"');

    expect(jsonResponse.status).toBe(413);
    expect(jsonResponse.contentType).toContain("application/json");
    const parsed = Schema.decodeUnknownSync(SubsonicJsonFailureSchema)(
      JSON.parse(jsonResponse.body),
    );
    expect(parsed["subsonic-response"].status).toBe("failed");
    expect(parsed["subsonic-response"].error.code).toBe(0);
  });

  test("keeps normal requests and ytmusic import working behind a trusted proxy", async () => {
    const takeoutPath = join(importDir, "takeout.json");
    await writeFile(takeoutPath, JSON.stringify({ playlists: [] }), "utf8");

    const { setupRes, importRes } = await withServer({ trustedProxies: [loopback] }, (base) =>
      Effect.gen(function* () {
        const setupRes = yield* sendRawRequest({
          base,
          method: "POST",
          path: "/api/v1/auth/setup",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "100.64.0.9",
          },
          chunks: [
            JSON.stringify({
              username: "owner",
              password: "valid-password-1234",
              displayName: "Owner",
            }),
          ],
        });
        const cookieHeader = setupRes.setCookies.map((c) => c.split(";")[0] ?? "").join("; ");
        const csrfCookie = setupRes.setCookies
          .map((c) => c.split(";")[0] ?? "")
          .find((c) => c.startsWith("sonar_csrf="));
        const csrfToken = csrfCookie === undefined ? "" : csrfCookie.slice("sonar_csrf=".length);
        const importRes = yield* sendRawRequest({
          base,
          method: "POST",
          path: "/api/v1/imports/ytmusic",
          headers: {
            "content-type": "application/json",
            cookie: cookieHeader,
            "x-sonar-csrf": csrfToken,
            "x-forwarded-for": "100.64.0.9",
          },
          chunks: [JSON.stringify({ takeoutPath })],
        });
        return { setupRes, importRes };
      }),
    );

    expect(setupRes.status).toBe(201);
    expect(importRes.status).toBe(202);
    expect(await countUsers()).toBe(1);
  });

  test("rejects GET, DELETE, malformed targets, and JSONP Subsonic requests when oversized", async () => {
    const [getRes, deleteRes, malformedRes, jsonpRes] = await withServer(
      { maxBodyBytes: 64 },
      (base) =>
        Effect.all([
          sendRawRequest({
            base,
            method: "GET",
            path: "/health",
            chunks: ["x".repeat(128)],
          }),
          sendRawRequest({
            base,
            method: "DELETE",
            path: "/api/v1/shares/any",
            chunked: true,
            chunks: ["x".repeat(128)],
          }),
          sendRawRequest({
            base,
            method: "POST",
            path: "//[",
            chunks: ["x".repeat(128)],
          }),
          sendRawRequest({
            base,
            method: "POST",
            path: "/rest/ping.view?f=jsonp&callback=evil",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            chunks: [`p=${"a".repeat(128)}`],
          }),
        ]),
    );

    expect(getRes.status).toBe(413);
    expect(deleteRes.status).toBe(413);
    expect(malformedRes.status).toBe(413);
    expect(malformedRes.contentType).toContain("application/problem+json");
    expect(jsonpRes.status).toBe(413);
    expect(jsonpRes.contentType).toContain("application/json");
    expect(jsonpRes.body).not.toContain("evil(");
    const parsed = Schema.decodeUnknownSync(SubsonicJsonFailureSchema)(JSON.parse(jsonpRes.body));
    expect(parsed["subsonic-response"].status).toBe("failed");
  });
});
