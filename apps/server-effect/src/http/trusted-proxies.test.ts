import { Effect, Option } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { IpNetwork } from "effect/net";
import { describe, expect, test } from "vitest";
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
