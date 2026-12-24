import { createHash } from "node:crypto";
import { Schema } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  createSubsonicTestApp,
  rotateSubsonicPassword,
  type SubsonicTestApp,
} from "./test/subsonic-kit.ts";

const Envelope = Schema.Struct({
  "subsonic-response": Schema.Struct({
    status: Schema.Literals(["ok", "failed"]),
    version: Schema.Literal("1.16.1"),
    type: Schema.Literal("sonar"),
    serverVersion: Schema.String,
    openSubsonic: Schema.Literal(true),
    error: Schema.optionalKey(
      Schema.Struct({ code: Schema.Number, message: Schema.optionalKey(Schema.String) }),
    ),
  }),
});

const Extensions = Schema.Struct({
  "subsonic-response": Schema.Struct({
    openSubsonicExtensions: Schema.Array(
      Schema.Struct({ name: Schema.String, versions: Schema.Array(Schema.Number) }),
    ),
  }),
});

const decodeEnvelope = Schema.decodeUnknownSync(Envelope);

const md5 = (value: string): string => createHash("md5").update(value).digest("hex");

const call = (app: SubsonicTestApp, path: string, init?: RequestInit) =>
  app.handle(new Request(`http://localhost${path}`, init));

const json = async (app: SubsonicTestApp, query: string) => {
  const response = await call(app, `/rest/ping.view?f=json&${query}`);
  expect(response.status).toBe(200);
  return decodeEnvelope(await response.json())["subsonic-response"];
};

const errorCode = async (app: SubsonicTestApp, query: string) =>
  (await json(app, query)).error?.code;

describe("Subsonic authentication", () => {
  let app: SubsonicTestApp;
  let password = "";

  beforeEach(async () => {
    app = await createSubsonicTestApp();
    password = await rotateSubsonicPassword(app, app.owner);
  });

  afterEach(async () => {
    await app.dispose();
  });

  test("answers XML by default with the OpenSubsonic envelope", async () => {
    const response = await call(app, `/rest/ping?u=owner&p=${password}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/xml");
    const body = await response.text();
    expect(body).toMatch(
      /^<\?xml version="1\.0" encoding="UTF-8"\?><subsonic-response xmlns="http:\/\/subsonic\.org\/restapi" status="ok" version="1\.16\.1" type="sonar" serverVersion="[^"]+" openSubsonic="true"\/>$/,
    );
  });

  test("accepts token, plain, hex and API key credentials", async () => {
    const salt = "c19b2d";
    expect((await json(app, `u=owner&t=${md5(password + salt)}&s=${salt}`)).status).toBe("ok");
    expect((await json(app, `u=OWNER&p=${password}`)).status).toBe("ok");
    const hex = Buffer.from(password, "utf8").toString("hex");
    expect((await json(app, `u=owner&p=enc:${hex}`)).status).toBe("ok");
    expect((await json(app, `u=owner&p=${encodeURIComponent("correct horse")}`)).status).toBe("ok");
    expect((await json(app, `apiKey=${password}`)).status).toBe("ok");
  });

  test("accepts form POST parameters", async () => {
    const response = await call(app, "/rest/ping.view", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ u: "owner", p: password, f: "json" }).toString(),
    });
    expect(decodeEnvelope(await response.json())["subsonic-response"].status).toBe("ok");
  });

  test("maps credential problems to Subsonic error codes", async () => {
    const salt = "abcdef";
    expect(await errorCode(app, `u=owner&t=${md5("correct horse" + salt)}&s=${salt}`)).toBe(40);
    expect(await errorCode(app, `u=owner&p=wrong`)).toBe(40);
    expect(await errorCode(app, `u=nobody&p=${password}`)).toBe(40);
    expect(await errorCode(app, "")).toBe(10);
    expect(await errorCode(app, "u=owner")).toBe(10);
    expect(await errorCode(app, `u=owner&t=${md5(password + salt)}`)).toBe(10);
    expect(await errorCode(app, `u=owner&t=${md5(password)}&s=`)).toBe(10);
    expect(await errorCode(app, `u=owner&t=abc&s=abc&p=${password}`)).toBe(43);
    expect(await errorCode(app, `u=owner&apiKey=${password}`)).toBe(43);
    expect(await errorCode(app, "apiKey=unknown-key")).toBe(44);
  });

  test("refuses jsonp and unknown methods", async () => {
    const jsonp = await call(app, `/rest/ping.view?f=jsonp&callback=x&u=owner&p=${password}`);
    expect(decodeEnvelope(await jsonp.json())["subsonic-response"].error?.code).toBe(0);
    const unknown = await call(app, `/rest/unknownMethod.view?f=json&u=owner&p=${password}`);
    const body = decodeEnvelope(await unknown.json())["subsonic-response"];
    expect(body.error).toEqual({ code: 0, message: "Unsupported method: unknownMethod" });
  });

  test("asks for credentials before revealing whether a method exists", async () => {
    const response = await call(app, "/rest/getPodcasts.view?f=json");
    expect(decodeEnvelope(await response.json())["subsonic-response"].error?.code).toBe(10);
  });

  test("does not let invalid API keys lock out a valid one", async () => {
    for (const attempt of Array.from({ length: 12 }, (_, index) => index)) {
      expect(await errorCode(app, `apiKey=wrong-${attempt}`)).toBe(44);
    }
    expect((await json(app, `apiKey=${password}`)).status).toBe("ok");
  });

  test("serves OpenSubsonic extensions without credentials", async () => {
    const response = await call(app, "/rest/getOpenSubsonicExtensions.view?f=json");
    const body = Schema.decodeUnknownSync(Extensions)(await response.json());
    expect(body["subsonic-response"].openSubsonicExtensions.map((item) => item.name)).toEqual([
      "formPost",
      "apiKeyAuthentication",
      "songLyrics",
      "indexBasedQueue",
      "topSongsByArtistId",
      "transcodeOffset",
    ]);
  });

  test("rate limits repeated failures like the login", async () => {
    for (const attempt of Array.from({ length: 10 }, (_, index) => index)) {
      expect(await errorCode(app, `u=owner&p=wrong-${attempt}`)).toBe(40);
    }
    const blocked = await json(app, `u=owner&p=${password}`);
    expect(blocked.error).toEqual({ code: 40, message: "Too many failed attempts" });
    expect((await json(app, `u=member&p=${encodeURIComponent("member horse")}`)).status).toBe("ok");
  });
});
