import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeHttpPlatform, NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer, Option } from "effect";
import { HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http";
import { IpNetwork } from "effect/net";
import { afterEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { withAppServices } from "./app.ts";
import { forwardedClientAddress } from "./trusted-proxies.ts";

const compose = IpNetwork.fromStringUnsafe("172.31.240.0/24");
const outerProxy = IpNetwork.fromStringUnsafe("10.9.0.2/32");

const echoClient = HttpServerRequest.HttpServerRequest.use((request) =>
  Effect.succeed(HttpServerResponse.text(Option.getOrElse(request.remoteAddress, () => "unknown"))),
);

const clientSeenBy = async (input: {
  readonly trustedProxies: ReadonlyArray<IpNetwork.IpNetwork>;
  readonly peer: string | undefined;
  readonly forwardedFor: string | undefined;
}): Promise<string> => {
  const headers = new Headers();
  if (input.forwardedFor !== undefined) headers.set("x-forwarded-for", input.forwardedFor);
  const request = HttpServerRequest.fromWeb(new Request("http://sonar.test/", { headers })).modify({
    remoteAddress: Option.fromUndefinedOr(input.peer),
  });
  const response = await Effect.runPromise(
    Effect.provideService(
      forwardedClientAddress(input.trustedProxies)(echoClient),
      HttpServerRequest.HttpServerRequest,
      request,
    ),
  );
  return HttpServerResponse.toWeb(response).text();
};

describe("client address behind trusted proxies", () => {
  test("ignores X-Forwarded-For when no proxy is trusted", async () => {
    expect(
      await clientSeenBy({ trustedProxies: [], peer: "100.64.0.5", forwardedFor: "203.0.113.9" }),
    ).toBe("100.64.0.5");
  });

  test("ignores X-Forwarded-For sent by a peer outside the trusted proxies", async () => {
    expect(
      await clientSeenBy({
        trustedProxies: [compose],
        peer: "100.64.0.5",
        forwardedFor: "203.0.113.9",
      }),
    ).toBe("100.64.0.5");
    expect(
      await clientSeenBy({
        trustedProxies: [compose],
        peer: undefined,
        forwardedFor: "203.0.113.9",
      }),
    ).toBe("unknown");
  });

  test("reads the client behind Caddy and the Compose gateway", async () => {
    expect(
      await clientSeenBy({
        trustedProxies: [compose],
        peer: "::ffff:172.31.240.3",
        forwardedFor: "100.64.0.5, 172.31.240.1",
      }),
    ).toBe("100.64.0.5");
  });

  test("keeps the rightmost untrusted hop of a chain, never a forged leftmost one", async () => {
    expect(
      await clientSeenBy({
        trustedProxies: [compose, outerProxy],
        peer: "172.31.240.3",
        forwardedFor: "6.6.6.6, 100.64.0.5, 10.9.0.2",
      }),
    ).toBe("100.64.0.5");
  });

  test("falls back to the direct proxy when a hop is malformed", async () => {
    for (const forwardedFor of ["not-an-ip", "100.64.0.5, garbage, 172.31.240.1", ""]) {
      expect(
        await clientSeenBy({ trustedProxies: [compose], peer: "172.31.240.3", forwardedFor }),
      ).toBe("172.31.240.3");
    }
  });
});

describe("trusted proxies wired into the served app", () => {
  let filename = "";

  afterEach(async () => {
    for (const suffix of ["", "-wal", "-shm"]) await rm(`${filename}${suffix}`, { force: true });
  });

  const loginStatuses = async (input: {
    readonly trustedProxies: ReadonlyArray<IpNetwork.IpNetwork>;
    readonly attempts: ReadonlyArray<string>;
  }): Promise<ReadonlyArray<number>> => {
    filename = join(tmpdir(), `sonar-proxy-${randomUUID()}.db`);
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    const served = HttpRouter.serve(
      withAppServices({
        filename,
        secret: "test-secret",
        config: { trustedProxies: input.trustedProxies },
      }),
    ).pipe(
      Layer.provideMerge(
        NodeHttpServer.layer(() => createServer(), { port: 0, host: "127.0.0.1" }),
      ),
      Layer.provide(NodeHttpPlatform.layer),
      Layer.provide(HttpRouter.disableLogger),
    );
    const login = (base: string, forwardedFor: string, index: number) =>
      Effect.promise(() =>
        fetch(`${base}/api/v1/auth/login`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": forwardedFor },
          body: JSON.stringify({ username: `sprayed-${index}`, password: "Summer2026!" }),
        }).then((response) => response.status),
      );
    return Effect.runPromise(
      HttpServer.addressFormattedWith((base) =>
        Effect.forEach(input.attempts, (forwardedFor, index) => login(base, forwardedFor, index)),
      ).pipe(Effect.provide(served)),
    );
  };

  test("a trusted peer gives each forwarded client its own address bucket", async () => {
    const statuses = await loginStatuses({
      trustedProxies: [IpNetwork.fromStringUnsafe("127.0.0.1/32")],
      attempts: [...Array<string>(31).fill("100.64.0.1"), "100.64.0.2"],
    });
    expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true);
    expect(statuses.slice(30)).toEqual([429, 401]);
  });

  test("an untrusted peer cannot pick a fresh address with X-Forwarded-For", async () => {
    const statuses = await loginStatuses({
      trustedProxies: [],
      attempts: Array.from({ length: 31 }, (_, index) => `203.0.113.${index}`),
    });
    expect(statuses.slice(0, 30).every((status) => status === 401)).toBe(true);
    expect(statuses.at(30)).toBe(429);
  });
});
