import { randomUUID } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeHttpPlatform, NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { IpNetwork } from "effect/net";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { withAppServices } from "./app.ts";

const TOKEN = "public-url-token";
const NOW = "2026-01-01T00:00:00.000Z";
const loopback = IpNetwork.fromStringUnsafe("127.0.0.1/32");

const getShare = (input: {
  readonly base: string;
  readonly headers: Readonly<Record<string, string>>;
}) =>
  Effect.promise(
    () =>
      new Promise<string>((resolve, reject) => {
        const target = new URL(`/share/${TOKEN}`, input.base);
        const outgoing = httpRequest(
          {
            hostname: target.hostname,
            port: target.port,
            path: target.pathname,
            headers: input.headers,
          },
          (incoming) => {
            const chunks: Array<Buffer> = [];
            incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
            incoming.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
          },
        );
        outgoing.on("error", reject);
        outgoing.end();
      }),
  );

const ogUrlOf = (html: string): string =>
  /property="og:url" content="([^"]*)"/.exec(html)?.[1] ?? "";

describe("public URLs built from requests", () => {
  let filename = "";

  beforeEach(async () => {
    filename = join(tmpdir(), `sonar-public-url-${randomUUID()}.db`);
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
          VALUES ('00000000-0000-7000-8000-000000000501', 'owner', 'Owner', 'x', 'owner', ${NOW})`;
        yield* sql`INSERT INTO albums (id, title, sort_title, year, added_at, updated_at)
          VALUES ('00000000-0000-7000-8000-000000000511', 'Album', 'album', 2025, ${NOW}, ${NOW})`;
        yield* sql`INSERT INTO share_links (id, token, created_by, target_type, target_id, created_at, expires_at)
          VALUES ('00000000-0000-7000-8000-000000000521', ${TOKEN}, '00000000-0000-7000-8000-000000000501',
            'album', '00000000-0000-7000-8000-000000000511', ${NOW}, NULL)`;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );
  });

  afterEach(async () => {
    for (const suffix of ["", "-wal", "-shm"]) await rm(`${filename}${suffix}`, { force: true });
  });

  const ogUrlServedWith = (input: {
    readonly config: Partial<ServerConfigShape>;
    readonly headers: Readonly<Record<string, string>>;
  }): Promise<string> => {
    const served = HttpRouter.serve(
      withAppServices({ filename, secret: "test-secret", config: input.config }),
    ).pipe(
      Layer.provideMerge(
        NodeHttpServer.layer(() => createServer(), { port: 0, host: "127.0.0.1" }),
      ),
      Layer.provide(NodeHttpPlatform.layer),
      Layer.provide(HttpRouter.disableLogger),
    );
    return Effect.runPromise(
      HttpServer.addressFormattedWith((base) =>
        getShare({ base, headers: input.headers }).pipe(Effect.map(ogUrlOf)),
      ).pipe(Effect.provide(served)),
    );
  };

  const forged = {
    host: "sonar.example:8080",
    "x-forwarded-for": "100.64.0.5",
    "x-forwarded-host": "evil.example",
    "x-forwarded-proto": "https",
  };

  test("an untrusted peer cannot choose the host or scheme with forwarded headers", async () => {
    expect(
      await ogUrlServedWith({
        config: { trustedProxies: [], publicOrigin: undefined },
        headers: forged,
      }),
    ).toBe(`http://sonar.example:8080/share/${TOKEN}`);
  });

  test("a trusted proxy supplies the forwarded host and scheme", async () => {
    expect(
      await ogUrlServedWith({
        config: { trustedProxies: [loopback], publicOrigin: undefined },
        headers: { ...forged, "x-forwarded-host": "sonar.tailnet.ts.net" },
      }),
    ).toBe(`https://sonar.tailnet.ts.net/share/${TOKEN}`);
  });

  test("a trusted proxy cannot inject a path or credentials through the forwarded host", async () => {
    for (const host of ["evil.example/phish", "user@evil.example", "evil.example, sonar.example"]) {
      expect(
        await ogUrlServedWith({
          config: { trustedProxies: [loopback], publicOrigin: undefined },
          headers: { ...forged, "x-forwarded-host": host },
        }),
      ).toBe(`https://sonar.example:8080/share/${TOKEN}`);
    }
  });

  test("the configured public URL wins over every request header", async () => {
    for (const trustedProxies of [[], [loopback]]) {
      expect(
        await ogUrlServedWith({
          config: { trustedProxies, publicOrigin: "https://sonar.example.ts.net" },
          headers: forged,
        }),
      ).toBe(`https://sonar.example.ts.net/share/${TOKEN}`);
    }
  });
});
