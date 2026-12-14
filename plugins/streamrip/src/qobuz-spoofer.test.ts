import { describe, expect, it } from "vitest";
import { Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { HttpClient, HttpClientError, type HttpClientShape } from "./http-client.ts";
import { getQobuzFormatId, getValidSecret, makeRequestSig, testSecret } from "./qobuz-spoofer.ts";

const FIXED_NOW = 1_767_225_600_000;
const TRACK_ID = "19512574";
const SECRET = "candidate";

const unused = () =>
  Effect.fail(new HttpClientError({ url: "unused", status: 0, message: "unused" }));

const makeProbeStub = (status: number) => {
  const urls: Array<string> = [];
  const shape: HttpClientShape = {
    get: (url) => {
      urls.push(url);
      return Effect.succeed(new Response("{}", { status }));
    },
    getJsonValue: unused,
    getText: unused,
    post: unused,
    postForm: unused,
    postJsonValue: unused,
    downloadToFile: () => Effect.succeed(0),
    head: () => Effect.succeed(0),
  };
  return { urls, layer: Layer.succeed(HttpClient, HttpClient.of(shape)) };
};

const timestampOf = (url: string): number => Number(new URL(url).searchParams.get("request_ts"));

const signatureOf = (url: string): string => new URL(url).searchParams.get("request_sig") ?? "";

describe("qobuz spoofer", () => {
  it("signe la sonde avec l'instant reçu en paramètre", async () => {
    const stub = makeProbeStub(200);

    const secret = await Effect.runPromise(
      Effect.provide(
        testSecret(
          { trackId: TRACK_ID, quality: 4, secret: SECRET, appId: "app-id", userAuthToken: "uat" },
          FIXED_NOW,
        ),
        stub.layer,
      ),
    );

    const url = stub.urls[0] ?? "";
    expect(secret).toBe(SECRET);
    expect(timestampOf(url)).toBe(FIXED_NOW / 1000);
    expect(signatureOf(url)).toBe(
      makeRequestSig({
        trackId: TRACK_ID,
        formatId: getQobuzFormatId(4),
        timestamp: FIXED_NOW / 1000,
        secret: SECRET,
      }),
    );
  });

  it("sonde les secrets avec l'instant de l'horloge", async () => {
    const stub = makeProbeStub(200);

    const secret = await Effect.runPromise(
      Effect.provide(
        TestClock.setTime(FIXED_NOW).pipe(
          Effect.andThen(getValidSecret([SECRET], { appId: "app-id", userAuthToken: "uat" })),
        ),
        Layer.merge(stub.layer, TestClock.layer()),
      ),
    );

    expect(secret).toBe(SECRET);
    expect(timestampOf(stub.urls[0] ?? "")).toBe(FIXED_NOW / 1000);
  });
});
