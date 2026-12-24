import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import {
  ALERT_CREATED_ID,
  ALERT_NEW_ADDRESS_ID,
  ALERT_REFUSED_ID,
  ALERTS,
  actorOf,
  DAY_MS,
  EVENTS,
  FOREIGN_EVENT_ID,
  GRANTS,
  KEPT_EVENT_ID,
  ME,
  NON_ALERT_ID,
  OLD_EVENT_ID,
  ofKind,
  ownerPassword,
  SEEN,
  sortText,
  SOON_TOKEN_ID,
  seedAlertFixture,
  serverToken,
  SUBSONIC,
  TOKENS,
  UNKNOWN_EVENT_ID,
  UNKNOWN_USER_ID,
  USERS,
  createSecurityTestApp,
  iso,
  type SecurityTestApp,
  type Session,
} from "./test/security-kit.ts";
import {
  asRecord,
  asStrictRecordArray,
  csrfOf,
  jsonRequest,
  readJsonObject,
  sessionCookie,
} from "./test-helpers.ts";

describe("security log and alerts", () => {
  let app: SecurityTestApp;
  let owner: Session;

  const call = (input: Parameters<SecurityTestApp["call"]>[0]) => app.call(input);
  const login = (username: string, password: string) => app.login(username, password);
  const addMember = (input: { readonly username: string; readonly password: string }) =>
    app.addMember(input);
  const fullToken = (name: string, password: string = ownerPassword) =>
    app.createFullToken({ session: owner, name, password });
  const eventsOf = (input: Parameters<SecurityTestApp["eventsOf"]>[0]) => app.eventsOf(input);
  const seedEvent = (input: Parameters<SecurityTestApp["seedEvent"]>[0]) => app.seedEvent(input);
  const runSql: SecurityTestApp["runSql"] = (effect) => app.runSql(effect);

  beforeEach(async () => {
    app = await createSecurityTestApp();
    owner = app.owner;
  });

  afterEach(async () => {
    await app.dispose();
  });

  test("password_changed records all actors and keeps a revoked token's identity", async () => {
    let password = ownerPassword;
    const bySession = await call({
      method: "PATCH",
      path: ME,
      session: owner,
      body: { currentPassword: password, newPassword: "second password" },
    });
    expect(bySession.status).toBe(200);
    password = "second password";
    const full = await fullToken("laptop", password);
    const byToken = await call({
      method: "PATCH",
      path: ME,
      token: full.token,
      body: { currentPassword: password, newPassword: "third password" },
    });
    expect(byToken.status).toBe(200);
    password = "third password";
    expect((await call({ method: "GET", path: ME, token: full.token })).status).toBe(401);
    const byKey = await call({
      method: "PATCH",
      path: ME,
      token: serverToken,
      body: { currentPassword: password, newPassword: "fourth password" },
    });
    expect(byKey.status).toBe(200);
    password = "fourth password";

    const ownerSession = await login("owner", password);
    const renamed = await call({
      method: "PATCH",
      path: ME,
      session: ownerSession,
      body: { displayName: "Owner" },
    });
    expect(renamed.status).toBe(200);
    const wrong = await call({
      method: "PATCH",
      path: ME,
      session: ownerSession,
      body: { currentPassword: "wrong password", newPassword: "fifth password" },
    });
    expect(wrong.status).toBe(401);

    const log = await eventsOf({ session: ownerSession });
    expect(log.header).toContain("no-store");
    const changed = ofKind({ items: log.items, kind: "password_changed" });
    expect(changed).toHaveLength(3);
    expect(changed.map(actorOf)).toEqual(
      expect.arrayContaining([
        { kind: "session", tokenId: null, name: null },
        { kind: "api_token", tokenId: full.id, name: "laptop" },
        { kind: "server_key", tokenId: null, name: null },
      ]),
    );
    expect(changed.every((item) => item["subject"] === null)).toBe(true);
  });

  test("subsonic_password_set records session, full token and server key actors", async () => {
    const full = await fullToken("subsonic-token");
    const rotate = async (auth: { readonly session?: Session; readonly token?: string }) => {
      const response = await call({ method: "PUT", path: SUBSONIC, ...auth });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
    };
    await rotate({ session: owner });
    await rotate({ token: full.token });
    await rotate({ token: serverToken });
    const revoked = await call({
      method: "DELETE",
      path: `${TOKENS}/${full.id}`,
      session: owner,
    });
    expect(revoked.status).toBe(204);

    const log = await eventsOf({ session: owner });
    const set = ofKind({ items: log.items, kind: "subsonic_password_set" });
    expect(set).toHaveLength(3);
    expect(set.map(actorOf)).toEqual(
      expect.arrayContaining([
        { kind: "session", tokenId: null, name: null },
        { kind: "api_token", tokenId: full.id, name: "subsonic-token" },
        { kind: "server_key", tokenId: null, name: null },
      ]),
    );
    expect(set.every((item) => item["subject"] === null)).toBe(true);
  });

  test("subsonic_password_removed ignores an empty removal and records all actors", async () => {
    expect((await call({ method: "DELETE", path: SUBSONIC, session: owner })).status).toBe(204);
    let log = await eventsOf({ session: owner });
    expect(ofKind({ items: log.items, kind: "subsonic_password_removed" })).toHaveLength(0);

    const full = await fullToken("remover");
    const rotate = (auth: { readonly session?: Session; readonly token?: string }) =>
      call({ method: "PUT", path: SUBSONIC, ...auth });
    const remove = (auth: { readonly session?: Session; readonly token?: string }) =>
      call({ method: "DELETE", path: SUBSONIC, ...auth });

    expect((await rotate({ session: owner })).status).toBe(200);
    expect((await remove({ token: full.token })).status).toBe(204);
    expect((await remove({ token: full.token })).status).toBe(204);
    expect((await rotate({ token: full.token })).status).toBe(200);
    expect((await remove({ session: owner })).status).toBe(204);
    expect((await rotate({ session: owner })).status).toBe(200);
    expect((await remove({ token: serverToken })).status).toBe(204);
    expect((await remove({ token: serverToken })).status).toBe(204);

    log = await eventsOf({ session: owner });
    const removed = ofKind({ items: log.items, kind: "subsonic_password_removed" });
    expect(removed).toHaveLength(3);
    expect(removed.map(actorOf)).toEqual(
      expect.arrayContaining([
        { kind: "session", tokenId: null, name: null },
        { kind: "api_token", tokenId: full.id, name: "remover" },
        { kind: "server_key", tokenId: null, name: null },
      ]),
    );
    expect(removed.every((item) => item["subject"] === null)).toBe(true);
  });

  test("account_created records the owner log with actors and subjects", async () => {
    const full = await fullToken("creator");
    const create = async (input: {
      readonly username: string;
      readonly session?: Session;
      readonly token?: string;
    }) => {
      const response = await call({
        method: "POST",
        path: USERS,
        ...(input.session === undefined ? {} : { session: input.session }),
        ...(input.token === undefined ? {} : { token: input.token }),
        body: { username: input.username, password: "account password" },
      });
      return response.status;
    };
    expect(await create({ username: "mia", session: owner })).toBe(201);
    expect(await create({ username: "noa", token: full.token })).toBe(201);
    expect(await create({ username: "zoe", token: serverToken })).toBe(201);
    expect(await create({ username: "MIA", session: owner })).toBe(409);

    const log = await eventsOf({ session: owner });
    const created = ofKind({ items: log.items, kind: "account_created" });
    expect(created).toHaveLength(3);
    expect(sortText(created.map((item) => item["subject"]))).toEqual(["mia", "noa", "zoe"]);
    expect(created.map(actorOf)).toEqual(
      expect.arrayContaining([
        { kind: "session", tokenId: null, name: null },
        { kind: "api_token", tokenId: full.id, name: "creator" },
        { kind: "server_key", tokenId: null, name: null },
      ]),
    );
  });

  test("account_password_reset lands in both the owner and the member logs", async () => {
    const miaId = await addMember({ username: "mia", password: "mia first" });
    const noaId = await addMember({ username: "noa", password: "noa first" });
    const zoeId = await addMember({ username: "zoe", password: "zoe first" });
    const full = await fullToken("resetter");
    const reset = async (input: {
      readonly userId: string;
      readonly password: string;
      readonly session?: Session;
      readonly token?: string;
    }) => {
      const response = await call({
        method: "PATCH",
        path: `${USERS}/${input.userId}`,
        ...(input.session === undefined ? {} : { session: input.session }),
        ...(input.token === undefined ? {} : { token: input.token }),
        body: { password: input.password },
      });
      expect(response.status).toBe(200);
    };
    await reset({ userId: miaId, password: "mia second", session: owner });
    await reset({ userId: noaId, password: "noa second", token: full.token });
    await reset({ userId: zoeId, password: "zoe second", token: serverToken });

    const ownerLog = await eventsOf({ session: owner });
    const ownerResets = ofKind({ items: ownerLog.items, kind: "account_password_reset" });
    expect(ownerResets).toHaveLength(3);
    expect(sortText(ownerResets.map((item) => item["subject"]))).toEqual(["mia", "noa", "zoe"]);
    expect(ownerResets.map(actorOf)).toEqual(
      expect.arrayContaining([
        { kind: "session", tokenId: null, name: null },
        { kind: "api_token", tokenId: full.id, name: "resetter" },
        { kind: "server_key", tokenId: null, name: null },
      ]),
    );

    const memberResets = async (username: string, password: string) => {
      const session = await login(username, password);
      const log = await eventsOf({ session });
      return ofKind({ items: log.items, kind: "account_password_reset" });
    };
    const [miaLog, noaLog, zoeLog] = await Promise.all([
      memberResets("mia", "mia second"),
      memberResets("noa", "noa second"),
      memberResets("zoe", "zoe second"),
    ]);
    expect(miaLog).toHaveLength(1);
    expect(miaLog[0]?.["subject"]).toBe("mia");
    expect(miaLog[0] === undefined ? {} : actorOf(miaLog[0])).toEqual({
      kind: "session",
      tokenId: null,
      name: null,
    });
    expect(noaLog).toHaveLength(1);
    expect(noaLog[0]?.["subject"]).toBe("noa");
    expect(noaLog[0] === undefined ? {} : actorOf(noaLog[0])).toEqual({
      kind: "api_token",
      tokenId: full.id,
      name: "resetter",
    });
    expect(zoeLog).toHaveLength(1);
    expect(zoeLog[0]?.["subject"]).toBe("zoe");
    expect(zoeLog[0] === undefined ? {} : actorOf(zoeLog[0])).toEqual({
      kind: "server_key",
      tokenId: null,
      name: null,
    });
  });

  test("federation_grant_created records the owner log with actors and subjects", async () => {
    const full = await fullToken("grant-creator");
    const createGrant = async (input: {
      readonly name: string;
      readonly session?: Session;
      readonly token?: string;
    }) => {
      const response = await call({
        method: "POST",
        path: GRANTS,
        ...(input.session === undefined ? {} : { session: input.session }),
        ...(input.token === undefined ? {} : { token: input.token }),
        body: { name: input.name },
      });
      expect(response.status).toBe(201);
      expect(response.headers.get("cache-control")).toBe("no-store");
    };
    await createGrant({ name: "Session grant", session: owner });
    await createGrant({ name: "Token grant", token: full.token });
    await createGrant({ name: "Key grant", token: serverToken });

    const log = await eventsOf({ session: owner });
    const created = ofKind({ items: log.items, kind: "federation_grant_created" });
    expect(created).toHaveLength(3);
    expect(sortText(created.map((item) => item["subject"]))).toEqual(
      sortText(["Key grant", "Session grant", "Token grant"]),
    );
    expect(created.map(actorOf)).toEqual(
      expect.arrayContaining([
        { kind: "session", tokenId: null, name: null },
        { kind: "api_token", tokenId: full.id, name: "grant-creator" },
        { kind: "server_key", tokenId: null, name: null },
      ]),
    );
  });

  test("federation_grant_revoked records actors and ignores an unknown grant", async () => {
    const full = await fullToken("grant-revoker");
    const createGrant = async (name: string) => {
      const response = await call({
        method: "POST",
        path: GRANTS,
        session: owner,
        body: { name },
      });
      expect(response.status).toBe(201);
      const body = await readJsonObject(response);
      return String(asRecord(body["grant"])["id"]);
    };
    const sessionGrant = await createGrant("Session revoked");
    const tokenGrant = await createGrant("Token revoked");
    const keyGrant = await createGrant("Key revoked");
    const revoke = (input: {
      readonly grantId: string;
      readonly session?: Session;
      readonly token?: string;
    }) =>
      call({
        method: "DELETE",
        path: `${GRANTS}/${input.grantId}`,
        ...(input.session === undefined ? {} : { session: input.session }),
        ...(input.token === undefined ? {} : { token: input.token }),
      });
    expect((await revoke({ grantId: sessionGrant, session: owner })).status).toBe(204);
    expect((await revoke({ grantId: tokenGrant, token: full.token })).status).toBe(204);
    expect((await revoke({ grantId: keyGrant, token: serverToken })).status).toBe(204);
    expect((await revoke({ grantId: UNKNOWN_EVENT_ID, session: owner })).status).toBe(404);

    const log = await eventsOf({ session: owner });
    const revoked = ofKind({ items: log.items, kind: "federation_grant_revoked" });
    expect(revoked).toHaveLength(3);
    expect(sortText(revoked.map((item) => item["subject"]))).toEqual(
      sortText(["Key revoked", "Session revoked", "Token revoked"]),
    );
    expect(revoked.map(actorOf)).toEqual(
      expect.arrayContaining([
        { kind: "session", tokenId: null, name: null },
        { kind: "api_token", tokenId: full.id, name: "grant-revoker" },
        { kind: "server_key", tokenId: null, name: null },
      ]),
    );
  });

  test("setup, logins and a server-key grant before setup leave no event", async () => {
    const freshFile = join(tmpdir(), `sonar-security-fresh-${randomUUID()}.db`);
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename: freshFile })));
    const fresh = createWebHandler({
      filename: freshFile,
      secret: "test-secret",
      config: { apiToken: serverToken },
    });
    try {
      const grant = await fresh.handler(
        jsonRequest("POST", GRANTS, {
          headers: { authorization: `Bearer ${serverToken}` },
          body: { name: "before setup" },
        }),
      );
      expect(grant.status).toBe(201);
      const setup = await fresh.handler(
        jsonRequest("POST", "/api/v1/auth/setup", {
          body: { username: "solo", password: ownerPassword },
        }),
      );
      expect(setup.status).toBe(201);
      const freshOwner = {
        cookie: sessionCookie(setup),
        csrf: csrfOf(await readJsonObject(setup)),
      };
      const empty = await fresh.handler(jsonRequest("GET", EVENTS, freshOwner));
      expect(empty.status).toBe(200);
      expect((await readJsonObject(empty))["items"]).toEqual([]);

      const created = await fresh.handler(
        jsonRequest("POST", USERS, {
          ...freshOwner,
          body: { username: "lea", password: "member horse" },
        }),
      );
      expect(created.status).toBe(201);
      const loggedIn = await fresh.handler(
        jsonRequest("POST", "/api/v1/auth/login", {
          body: { username: "lea", password: "member horse" },
        }),
      );
      const memberSession = {
        cookie: sessionCookie(loggedIn),
        csrf: csrfOf(await readJsonObject(loggedIn)),
      };
      const memberLog = await fresh.handler(jsonRequest("GET", EVENTS, memberSession));
      expect(memberLog.status).toBe(200);
      expect((await readJsonObject(memberLog))["items"]).toEqual([]);
    } finally {
      await fresh.dispose();
      await rm(freshFile, { force: true });
    }
  });

  test("refused or empty actions write nothing", async () => {
    const memberId = await addMember({ username: "lea", password: "first password" });
    const member = await login("lea", "first password");
    const attempts = [
      await call({
        method: "PATCH",
        path: ME,
        session: owner,
        body: { currentPassword: "wrong password", newPassword: "never" },
      }),
      await call({
        method: "PATCH",
        path: ME,
        session: owner,
        body: { displayName: "Renamed" },
      }),
      await call({
        method: "PATCH",
        path: `${USERS}/${memberId}`,
        session: owner,
        body: {},
      }),
      await call({
        method: "PATCH",
        path: `${USERS}/${app.ownerId}`,
        session: owner,
        body: { password: "never" },
      }),
      await call({ method: "DELETE", path: `${USERS}/${memberId}`, session: member }),
      await call({ method: "DELETE", path: `${USERS}/${UNKNOWN_USER_ID}`, session: owner }),
      await call({
        method: "POST",
        path: USERS,
        session: owner,
        body: { username: "LEA", password: "another password" },
      }),
      await call({
        method: "POST",
        path: USERS,
        session: owner,
        body: { username: "x", password: "" },
      }),
      await call({ method: "DELETE", path: SUBSONIC, session: owner }),
      await call({ method: "DELETE", path: `${GRANTS}/${UNKNOWN_EVENT_ID}`, session: owner }),
      await call({ method: "POST", path: GRANTS, session: owner, body: { name: "  " } }),
    ];
    expect(attempts.map((response) => response.status)).toEqual([
      401, 200, 422, 409, 403, 404, 409, 422, 204, 404, 422,
    ]);

    const ownerLog = await eventsOf({ session: owner });
    expect(ownerLog.items.map((item) => item["kind"])).toEqual(["account_created"]);
    const memberLog = await eventsOf({ session: member });
    expect(memberLog.items).toEqual([]);
  });

  test("each account reads only its own log", async () => {
    const memberId = await addMember({ username: "lea", password: "first password" });
    expect(memberId.length).toBeGreaterThan(0);
    const member = await login("lea", "first password");
    expect((await eventsOf({ session: member })).items).toEqual([]);

    const memberChanged = await call({
      method: "PATCH",
      path: ME,
      session: member,
      body: { currentPassword: "first password", newPassword: "second password" },
    });
    expect(memberChanged.status).toBe(200);
    const ownerChanged = await call({
      method: "PATCH",
      path: ME,
      session: owner,
      body: { currentPassword: ownerPassword, newPassword: "new owner password" },
    });
    expect(ownerChanged.status).toBe(200);

    const memberLog = await eventsOf({ session: member });
    const ownerLog = await eventsOf({ session: owner });
    const memberPasswords = ofKind({ items: memberLog.items, kind: "password_changed" });
    const ownerPasswords = ofKind({ items: ownerLog.items, kind: "password_changed" });
    expect(memberPasswords).toHaveLength(1);
    expect(ownerPasswords).toHaveLength(1);
    const ownerIds = new Set(ownerLog.items.map((item) => String(item["id"])));
    expect(memberLog.items.every((item) => !ownerIds.has(String(item["id"])))).toBe(true);
    expect(memberLog.items.map((item) => item["id"])).not.toContain(ownerPasswords[0]?.["id"]);
    expect(
      ownerLog.items.some(
        (item) => item["kind"] === "account_created" && item["subject"] === "lea",
      ),
    ).toBe(true);
    expect(memberLog.items.some((item) => item["kind"] === "account_created")).toBe(false);
  });

  test("security events paginate newest first and reject out of bounds", async () => {
    await addMember({ username: "lea", password: "first password" });
    const member = await login("lea", "first password");
    for (let index = 0; index < 5; index += 1) {
      const rotated = await call({ method: "PUT", path: SUBSONIC, session: member });
      expect(rotated.status).toBe(200);
    }
    const all = await eventsOf({ session: member });
    expect({
      total: all.total,
      limit: all.limit,
      offset: all.offset,
      length: all.items.length,
    }).toEqual({ total: 5, limit: 50, offset: 0, length: 5 });
    const ids = all.items.map((item) => String(item["id"]));
    expect(ids).toEqual([...ids].sort((left, right) => right.localeCompare(left)));

    const first = await eventsOf({ session: member, query: "?limit=2&offset=0" });
    const second = await eventsOf({ session: member, query: "?limit=2&offset=2" });
    const third = await eventsOf({ session: member, query: "?limit=2&offset=4" });
    expect({
      total: first.total,
      limit: first.limit,
      offset: first.offset,
      length: first.items.length,
    }).toEqual({ total: 5, limit: 2, offset: 0, length: 2 });
    expect(second.items).toHaveLength(2);
    expect(second.offset).toBe(2);
    expect(third.items).toHaveLength(1);
    expect(third.offset).toBe(4);
    expect(
      [...first.items, ...second.items, ...third.items].map((item) => String(item["id"])),
    ).toEqual(ids);

    for (const query of ["?limit=0", "?limit=201", "?limit=abc", "?offset=-1"]) {
      const response = await call({
        method: "GET",
        path: `${EVENTS}${query}`,
        session: member,
      });
      expect({
        query,
        status: response.status,
        code: (await readJsonObject(response))["code"],
      }).toEqual({ query, status: 422, code: "invalid_limit" });
    }
  });

  test("alerts expose unseen events and expiring tokens, then mark only own alerts seen", async () => {
    const full = await fullToken("alert-token");
    const memberId = await addMember({ username: "lea", password: "member password" });
    const { soon } = await seedAlertFixture({ app, memberId });
    const firstAlerts = await call({ method: "GET", path: ALERTS, session: owner });
    expect(firstAlerts.status).toBe(200);
    expect(firstAlerts.headers.get("cache-control")).toContain("no-store");
    const firstBody = await readJsonObject(firstAlerts);
    const alertEvents = asStrictRecordArray(firstBody["events"]);
    const expiringTokens = asStrictRecordArray(firstBody["expiringTokens"]);
    expect(expiringTokens.map((token) => token["name"])).toEqual(["soon", "later"]);
    expect(expiringTokens[0]).toMatchObject({
      id: SOON_TOKEN_ID,
      name: "soon",
      scope: "read",
      expiresAt: soon,
      lastUsedAt: null,
      lastUsedAddress: null,
      allowedNetworks: [],
      parentId: null,
      fromServerKey: false,
    });
    const alertIds = new Set(alertEvents.map((event) => String(event["id"])));
    expect(alertIds.has(ALERT_CREATED_ID)).toBe(true);
    expect(alertIds.has(ALERT_NEW_ADDRESS_ID)).toBe(true);
    expect(alertIds.has(ALERT_REFUSED_ID)).toBe(true);
    expect(alertIds.has(NON_ALERT_ID)).toBe(false);
    expect(alertIds.has(FOREIGN_EVENT_ID)).toBe(false);
    expect(
      alertEvents.every((event) =>
        ["token_created", "token_new_address", "token_refused_address"].includes(
          String(event["kind"]),
        ),
      ),
    ).toBe(true);
    const alertIdsDescending = alertEvents.map((event) => String(event["id"]));
    expect(alertIdsDescending).toEqual(
      [...alertIdsDescending].sort((left, right) => right.localeCompare(left)),
    );

    for (const token of [full.token, serverToken]) {
      const refused = await call({
        method: "POST",
        path: SEEN,
        token,
        body: { eventIds: [ALERT_CREATED_ID] },
      });
      expect(refused.status).toBe(401);
    }
    const noCsrf = await app.web.handler(
      jsonRequest("POST", SEEN, {
        cookie: owner.cookie,
        body: { eventIds: [ALERT_CREATED_ID] },
      }),
    );
    expect(noCsrf.status).toBe(403);
    for (const body of [
      { eventIds: [] },
      { eventIds: Array.from({ length: 51 }, () => ALERT_CREATED_ID) },
      { eventIds: ["not-a-uuid"] },
      { eventIds: [ALERT_CREATED_ID], extra: true },
    ]) {
      const invalid = await call({ method: "POST", path: SEEN, session: owner, body });
      expect(invalid.status).toBe(422);
      expect(await readJsonObject(invalid)).toMatchObject({ code: "invalid_body" });
    }
    const stillThere = await call({ method: "GET", path: ALERTS, session: owner });
    const stillIds = asStrictRecordArray((await readJsonObject(stillThere))["events"]).map(
      (event) => String(event["id"]),
    );
    expect(stillIds).toContain(ALERT_CREATED_ID);

    const idsToMark = alertEvents.map((event) => String(event["id"]));
    const marked = await call({
      method: "POST",
      path: SEEN,
      session: owner,
      body: { eventIds: [...idsToMark, UNKNOWN_EVENT_ID, FOREIGN_EVENT_ID] },
    });
    expect(marked.status).toBe(204);
    expect(marked.headers.get("cache-control")).toBe("no-store");

    const after = await call({ method: "GET", path: ALERTS, session: owner });
    expect(asStrictRecordArray((await readJsonObject(after))["events"])).toEqual([]);
    const log = await eventsOf({ session: owner });
    const markedEvents = log.items.filter((item) => idsToMark.includes(String(item["id"])));
    expect(markedEvents).toHaveLength(idsToMark.length);
    expect(markedEvents.every((item) => typeof item["seenAt"] === "string")).toBe(true);
    const nonAlert = log.items.find((item) => String(item["id"]) === NON_ALERT_ID);
    expect(nonAlert?.["seenAt"]).toBeNull();
    expect(log.items.some((item) => String(item["id"]) === FOREIGN_EVENT_ID)).toBe(false);

    const member = await login("lea", "member password");
    const memberAlerts = await call({ method: "GET", path: ALERTS, session: member });
    const foreignEvents = asStrictRecordArray((await readJsonObject(memberAlerts))["events"]);
    expect(foreignEvents.map((event) => String(event["id"]))).toContain(FOREIGN_EVENT_ID);
    expect(
      foreignEvents.find((event) => String(event["id"]) === FOREIGN_EVENT_ID)?.["seenAt"],
    ).toBeNull();
  });

  test("security events older than 365 days are hidden, then dropped on write", async () => {
    const now = Date.now();
    await seedEvent({
      id: OLD_EVENT_ID,
      userId: app.ownerId,
      kind: "password_changed",
      subject: null,
      createdAt: iso(now - 366 * DAY_MS),
    });
    await seedEvent({
      id: KEPT_EVENT_ID,
      userId: app.ownerId,
      kind: "password_changed",
      subject: null,
      createdAt: iso(now - 364 * DAY_MS),
    });
    const before = await eventsOf({ session: owner });
    expect(before.items.map((item) => String(item["id"]))).not.toContain(OLD_EVENT_ID);
    expect((await call({ method: "PUT", path: SUBSONIC, session: owner })).status).toBe(200);
    const log = await eventsOf({ session: owner });
    const ids = log.items.map((item) => String(item["id"]));
    expect(ids).not.toContain(OLD_EVENT_ID);
    expect(ids).toContain(KEPT_EVENT_ID);
    expect(ofKind({ items: log.items, kind: "subsonic_password_set" })).toHaveLength(1);
  });

  test("deleting a member deletes its log and keeps the owner's entry", async () => {
    const memberId = await addMember({ username: "lea", password: "first password" });
    const reset = await call({
      method: "PATCH",
      path: `${USERS}/${memberId}`,
      session: owner,
      body: { password: "second password" },
    });
    expect(reset.status).toBe(200);
    const member = await login("lea", "second password");
    expect(
      ofKind({
        items: (await eventsOf({ session: member })).items,
        kind: "account_password_reset",
      }),
    ).toHaveLength(1);

    const removed = await call({
      method: "DELETE",
      path: `${USERS}/${memberId}`,
      session: owner,
    });
    expect(removed.status).toBe(204);
    const counts = await runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        return yield* sql<{ total: number }>`
          SELECT COUNT(*) AS total FROM security_events WHERE user_id = ${memberId}`;
      }),
    );
    expect(counts[0]?.total ?? -1).toBe(0);
    const ownerLog = await eventsOf({ session: owner });
    const leaKinds = ownerLog.items
      .filter((item) => item["subject"] === "lea")
      .map((item) => item["kind"]);
    expect(leaKinds).toEqual(
      expect.arrayContaining(["account_created", "account_password_reset", "account_deleted"]),
    );
    const deleted = ofKind({ items: ownerLog.items, kind: "account_deleted" });
    expect(deleted).toHaveLength(1);
    expect(deleted[0]?.["subject"]).toBe("lea");
  });

  test("the log and alerts require full read access", async () => {
    const created = await call({
      method: "POST",
      path: TOKENS,
      session: owner,
      body: { name: "reader", scope: "read", expiresInDays: 1 },
    });
    expect(created.status).toBe(201);
    const token = String((await readJsonObject(created))["token"]);
    const anonymousEvents = await call({ method: "GET", path: EVENTS });
    expect(anonymousEvents.status).toBe(401);
    const anonymousAlerts = await call({ method: "GET", path: ALERTS });
    expect(anonymousAlerts.status).toBe(401);
    const narrowEvents = await call({ method: "GET", path: EVENTS, token });
    expect(narrowEvents.status).toBe(403);
    expect(await readJsonObject(narrowEvents)).toMatchObject({ code: "insufficient_scope" });
    const narrowAlerts = await call({ method: "GET", path: ALERTS, token });
    expect(narrowAlerts.status).toBe(403);
    expect((await call({ method: "GET", path: EVENTS, token: serverToken })).status).toBe(200);
    expect((await call({ method: "GET", path: ALERTS, token: serverToken })).status).toBe(200);
  });
});
