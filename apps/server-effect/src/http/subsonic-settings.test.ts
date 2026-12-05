import { Schema } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { jsonRequest, readJsonObject } from "./test-helpers.ts";
import {
  createSubsonicTestApp,
  rotateSubsonicPassword,
  type SubsonicTestApp,
} from "./test/subsonic-kit.ts";

const SettingsBody = Schema.Struct({
  configured: Schema.Boolean,
  username: Schema.String,
  restPath: Schema.Literal("/rest"),
  createdAt: Schema.NullOr(Schema.String),
});

const PasswordBody = Schema.Struct({
  username: Schema.String,
  password: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{24}$/)),
  createdAt: Schema.String,
});

const decodeSettings = Schema.decodeUnknownSync(SettingsBody);
const decodePassword = Schema.decodeUnknownSync(PasswordBody);

const ping = (app: SubsonicTestApp, query: string) =>
  app.handle(new Request(`http://localhost/rest/ping.view?f=json&${query}`));

const pingStatus = async (app: SubsonicTestApp, query: string): Promise<unknown> => {
  const body = await readJsonObject(await ping(app, query));
  const envelope = body["subsonic-response"];
  return typeof envelope === "object" && envelope !== null && "status" in envelope
    ? envelope.status
    : undefined;
};

describe("Subsonic password settings", () => {
  let app: SubsonicTestApp;

  beforeEach(async () => {
    app = await createSubsonicTestApp();
  });

  afterEach(async () => {
    await app.dispose();
  });

  test("reports an unconfigured account without secrets", async () => {
    const response = await app.handle(
      jsonRequest("GET", "/api/v1/settings/subsonic", { cookie: app.owner.cookie }),
    );
    expect(response.status).toBe(200);
    expect(decodeSettings(await response.json())).toEqual({
      configured: false,
      username: "owner",
      restPath: "/rest",
      createdAt: null,
    });
  });

  test("requires a session and a CSRF token", async () => {
    const anonymous = await app.handle(jsonRequest("GET", "/api/v1/settings/subsonic"));
    expect(anonymous.status).toBe(401);
    const withoutCsrf = await app.handle(
      jsonRequest("PUT", "/api/v1/settings/subsonic", { cookie: app.owner.cookie }),
    );
    expect(withoutCsrf.status).toBe(403);
    const revokeWithoutCsrf = await app.handle(
      jsonRequest("DELETE", "/api/v1/settings/subsonic", { cookie: app.owner.cookie }),
    );
    expect(revokeWithoutCsrf.status).toBe(403);
  });

  test("returns the password once, never in the status", async () => {
    const response = await app.handle(
      jsonRequest("PUT", "/api/v1/settings/subsonic", {
        cookie: app.owner.cookie,
        csrf: app.owner.csrf,
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const created = decodePassword(await response.json());
    expect(created.username).toBe("owner");

    const status = await app.handle(
      jsonRequest("GET", "/api/v1/settings/subsonic", { cookie: app.owner.cookie }),
    );
    const text = await status.text();
    expect(text).not.toContain(created.password);
    expect(decodeSettings(JSON.parse(text))).toMatchObject({
      configured: true,
      createdAt: created.createdAt,
    });
  });

  test("rotation invalidates the previous password and revocation is idempotent", async () => {
    const first = await rotateSubsonicPassword(app, app.owner);
    expect(await pingStatus(app, `u=owner&p=${first}`)).toBe("ok");
    const second = await rotateSubsonicPassword(app, app.owner);
    expect(second).not.toBe(first);
    expect(await pingStatus(app, `u=owner&p=${first}`)).toBe("failed");
    expect(await pingStatus(app, `apiKey=${second}`)).toBe("ok");

    for (const attempt of [1, 2]) {
      const revoked = await app.handle(
        jsonRequest("DELETE", "/api/v1/settings/subsonic", {
          cookie: app.owner.cookie,
          csrf: app.owner.csrf,
        }),
      );
      expect(revoked.status, `revoke ${attempt}`).toBe(204);
    }
    expect(await pingStatus(app, `apiKey=${second}`)).toBe("failed");
  });

  test("keeps each account's password separate", async () => {
    const ownerPassword = await rotateSubsonicPassword(app, app.owner);
    expect(await pingStatus(app, `u=member&p=${ownerPassword}`)).toBe("failed");
    const memberStatus = await app.handle(
      jsonRequest("GET", "/api/v1/settings/subsonic", { cookie: app.member.cookie }),
    );
    expect(decodeSettings(await memberStatus.json())).toMatchObject({
      configured: false,
      username: "member",
    });
  });
});
