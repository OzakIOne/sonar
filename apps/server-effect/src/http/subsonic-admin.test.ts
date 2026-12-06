import { Effect, Schema } from "effect";
import { UrlParams } from "effect/http";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { subsonicRedactionLayer } from "./subsonic-routes.ts";
import {
  createSubsonicTestApp,
  ids,
  rotateSubsonicPassword,
  type SubsonicTestApp,
} from "./test/subsonic-kit.ts";

const ErrorShape = Schema.Struct({ code: Schema.Number, message: Schema.String });

const ShareShape = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
  description: Schema.optionalKey(Schema.String),
  username: Schema.String,
  created: Schema.String,
  expires: Schema.optionalKey(Schema.String),
  visitCount: Schema.Number,
  entry: Schema.Array(Schema.Struct({ id: Schema.String })),
});

const RadioStationShape = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  streamUrl: Schema.String,
  homePageUrl: Schema.optionalKey(Schema.String),
});

const UserShape = Schema.Struct({
  username: Schema.String,
  adminRole: Schema.Boolean,
  shareRole: Schema.Boolean,
});

const ScanStatusShape = Schema.Struct({
  scanning: Schema.Boolean,
  count: Schema.Number,
  folderCount: Schema.Number,
  lastScan: Schema.optionalKey(Schema.String),
});

const ResponseBody = Schema.Struct({
  status: Schema.Literals(["ok", "failed"]),
  error: Schema.optionalKey(ErrorShape),
  shares: Schema.optionalKey(Schema.Struct({ share: Schema.Array(ShareShape) })),
  internetRadioStations: Schema.optionalKey(
    Schema.Struct({ internetRadioStation: Schema.Array(RadioStationShape) }),
  ),
  users: Schema.optionalKey(Schema.Struct({ user: Schema.Array(UserShape) })),
  user: Schema.optionalKey(UserShape),
  scanStatus: Schema.optionalKey(ScanStatusShape),
});

const decodeEnvelope = Schema.decodeUnknownSync(
  Schema.Struct({ "subsonic-response": ResponseBody }),
);

const callJson = async (app: SubsonicTestApp, path: string, apiKey: string) => {
  const separator = path.includes("?") ? "&" : "?";
  const response = await app.handle(
    new Request(`http://localhost/rest/${path}${separator}f=json&apiKey=${apiKey}`),
  );
  expect(response.status).toBe(200);
  return decodeEnvelope(await response.json())["subsonic-response"];
};

const callXml = async (app: SubsonicTestApp, path: string, apiKey: string) => {
  const separator = path.includes("?") ? "&" : "?";
  const response = await app.handle(
    new Request(`http://localhost/rest/${path}${separator}apiKey=${apiKey}`),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/xml");
  return response.text();
};

describe("Subsonic shares, internet radio, user administration, and scan", () => {
  let app: SubsonicTestApp;
  let ownerKey = "";
  let memberKey = "";

  beforeAll(async () => {
    app = await createSubsonicTestApp();
    ownerKey = await rotateSubsonicPassword(app, app.owner);
    memberKey = await rotateSubsonicPassword(app, app.member);
  });

  afterAll(async () => {
    await app.dispose();
  });

  test("manages shares per account with expiry validation and isolation", async () => {
    expect(
      (await callJson(app, `createShare?id=${ids.track}&id=${ids.otherTrack}`, ownerKey)).error
        ?.code,
    ).toBe(0);
    expect(
      (await callJson(app, `createShare?id=${ids.track}&expires=1000`, ownerKey)).error?.code,
    ).toBe(0);
    expect((await callJson(app, "createShare?id=missing", ownerKey)).error?.code).toBe(70);

    const futureMs = Date.now() + 86_400_000;
    const created = await callJson(
      app,
      `createShare?id=${ids.track}&description=Partage&expires=${futureMs}`,
      ownerKey,
    );
    expect(created.status).toBe("ok");
    const share = created.shares?.share[0];
    expect(share).toBeDefined();
    expect(share?.description).toBe("Partage");
    expect(share?.url).toContain("/share/");
    expect(share?.entry.map((entry) => entry.id)).toEqual([ids.track]);

    const memberShares = await callJson(app, "getShares", memberKey);
    expect(memberShares.shares?.share).toEqual([]);
    expect(
      (await callJson(app, `updateShare?id=${share?.id}&description=Hijack`, memberKey)).error
        ?.code,
    ).toBe(70);
    expect((await callJson(app, `deleteShare?id=${share?.id}`, memberKey)).error?.code).toBe(70);

    expect(
      (await callJson(app, `updateShare?id=${share?.id}&description=Updated&expires=0`, ownerKey))
        .status,
    ).toBe("ok");
    const listed = await callJson(app, "getShares", ownerKey);
    expect(listed.shares?.share[0]?.description).toBe("Updated");
    expect(listed.shares?.share[0]?.expires).toBeUndefined();

    const xml = await callXml(app, "getShares", ownerKey);
    expect(xml).toContain('description="Updated"');

    expect((await callJson(app, `deleteShare?id=${share?.id}`, ownerKey)).status).toBe("ok");
    expect((await callJson(app, "getShares", ownerKey)).shares?.share).toEqual([]);
  });

  test("manages internet radio stations with owner-only writes and strict URL validation", async () => {
    expect(
      (
        await callJson(
          app,
          "createInternetRadioStation?name=Bad&streamUrl=file:///etc/passwd",
          ownerKey,
        )
      ).error?.code,
    ).toBe(0);
    expect(
      (
        await callJson(
          app,
          "createInternetRadioStation?name=Creds&streamUrl=https://user:pass@radio.example/stream",
          ownerKey,
        )
      ).error?.code,
    ).toBe(0);
    expect(
      (
        await callJson(
          app,
          "createInternetRadioStation?name=Member&streamUrl=https://radio.example/stream",
          memberKey,
        )
      ).error?.code,
    ).toBe(50);

    expect(
      (
        await callJson(
          app,
          "createInternetRadioStation?name=FIP&streamUrl=https://stream.radiofrance.fr/fip/fip.m3u8&homepageUrl=https://www.radiofrance.fr/fip",
          ownerKey,
        )
      ).status,
    ).toBe("ok");

    const memberList = await callJson(app, "getInternetRadioStations", memberKey);
    expect(memberList.status).toBe("ok");
    const station = memberList.internetRadioStations?.internetRadioStation[0];
    expect(station?.name).toBe("FIP");
    expect(station?.homePageUrl).toBe("https://www.radiofrance.fr/fip");

    expect(
      (
        await callJson(
          app,
          `updateInternetRadioStation?id=${station?.id}&name=FIP%20Rock&streamUrl=https://stream.radiofrance.fr/fiprock/fiprock.m3u8`,
          ownerKey,
        )
      ).status,
    ).toBe("ok");
    const xml = await callXml(app, "getInternetRadioStations", ownerKey);
    expect(xml).toContain('name="FIP Rock"');

    expect(
      (await callJson(app, `deleteInternetRadioStation?id=${station?.id}`, memberKey)).error?.code,
    ).toBe(50);
    expect(
      (await callJson(app, `deleteInternetRadioStation?id=${station?.id}`, ownerKey)).status,
    ).toBe("ok");
    expect(
      (await callJson(app, "getInternetRadioStations", ownerKey)).internetRadioStations
        ?.internetRadioStation,
    ).toEqual([]);
  });

  test("administers member accounts via A2 services and protects the owner account", async () => {
    expect((await callJson(app, "getUsers", memberKey)).error?.code).toBe(50);
    expect(
      (await callJson(app, "createUser?username=guest&password=guest%20password", memberKey)).error
        ?.code,
    ).toBe(50);
    expect(
      (
        await callJson(
          app,
          "createUser?username=badadmin&password=good%20password&adminRole=true",
          ownerKey,
        )
      ).error?.code,
    ).toBe(0);

    const encPass = `enc:${Buffer.from("new secret pass", "utf8").toString("hex")}`;
    expect(
      (await callJson(app, `createUser?username=subuser&password=${encPass}`, ownerKey)).status,
    ).toBe("ok");

    const usersList = await callJson(app, "getUsers", ownerKey);
    expect(
      usersList.users?.user.some((user) => user.username === "subuser" && user.shareRole),
    ).toBe(true);

    expect(
      (await callJson(app, "changePassword?username=owner&password=new%20owner%20pass", ownerKey))
        .error?.code,
    ).toBe(50);
    expect((await callJson(app, "deleteUser?username=owner", ownerKey)).error?.code).toBe(50);

    expect(
      (await callJson(app, "changePassword?username=subuser&password=updated%20pass", ownerKey))
        .status,
    ).toBe("ok");
    expect(
      (await callJson(app, "updateUser?username=subuser&password=updated%20pass%202", ownerKey))
        .status,
    ).toBe("ok");
    expect((await callJson(app, "deleteUser?username=subuser", ownerKey)).status).toBe("ok");
    expect((await callJson(app, "deleteUser?username=subuser", ownerKey)).error?.code).toBe(70);
  });

  test("reads scan status for all users and restricts startScan to owner", async () => {
    const memberStatus = await callJson(app, "getScanStatus", memberKey);
    expect(memberStatus.status).toBe("ok");
    expect(memberStatus.scanStatus?.folderCount).toBe(1);
    expect((memberStatus.scanStatus?.count ?? 0) >= 1).toBe(true);

    expect((await callJson(app, "startScan", memberKey)).error?.code).toBe(50);

    const started = await callJson(app, "startScan", ownerKey);
    expect(started.status).toBe("ok");
    expect(started.scanStatus?.folderCount).toBe(1);

    const xml = await callXml(app, "getScanStatus", ownerKey);
    expect(xml).toContain("<scanStatus");
  });

  test("security regressions: redacts password, ignores spoofed forwarded host, rejects CR/LF in radio URLs", async () => {
    const redacted = await Effect.runPromise(
      Effect.service(UrlParams.CurrentRedactedNames).pipe(Effect.provide(subsonicRedactionLayer)),
    );
    expect(redacted).toContain("password");

    expect(
      (
        await callJson(
          app,
          `createInternetRadioStation?name=CRLF&streamUrl=${encodeURIComponent("https://radio.example/live\r\n#EXTM3U")}`,
          ownerKey,
        )
      ).error?.code,
    ).toBe(0);

    const response = await app.handle(
      new Request(`http://localhost/rest/createShare?f=json&apiKey=${ownerKey}&id=${ids.track}`, {
        headers: { "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" },
      }),
    );
    const body = decodeEnvelope(await response.json())["subsonic-response"];
    const share = body.shares?.share[0];
    expect(share?.url).not.toContain("evil.example");
    expect(share?.url.startsWith("http://")).toBe(true);
    if (share !== undefined) {
      await callJson(app, `deleteShare?id=${share.id}`, ownerKey);
    }
  });
});
