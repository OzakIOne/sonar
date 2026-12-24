import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { createApiToken as newApiToken, hashToken } from "../../auth/tokens.ts";
import { databaseLayer } from "../../db/database.ts";
import { runMigrations } from "../../db/migrate.ts";
import { insertApiToken } from "../../repositories/api-tokens.ts";
import { createWebHandler } from "../app.ts";
import {
  asRecord,
  asStrictRecordArray,
  csrfOf,
  jsonRequest,
  readJsonObject,
  sessionCookie,
} from "../test-helpers.ts";

export const EVENTS = "/api/v1/settings/security-events";
export const ALERTS = "/api/v1/settings/security-alerts";
export const SEEN = "/api/v1/settings/security-alerts/seen";
export const TOKENS = "/api/v1/settings/api-tokens";
export const USERS = "/api/v1/users";
export const GRANTS = "/api/v1/federation/grants";
export const SUBSONIC = "/api/v1/settings/subsonic";
export const ME = "/api/v1/auth/me";
export const serverToken = "security-test-server-token-0123456789abcdef";
export const ownerPassword = "correct horse";
export const ALERT_CREATED_ID = "01900000-0000-7000-8000-000000000001";
export const ALERT_NEW_ADDRESS_ID = "01900000-0000-7000-8000-000000000002";
export const ALERT_REFUSED_ID = "01900000-0000-7000-8000-000000000003";
export const NON_ALERT_ID = "01900000-0000-7000-8000-000000000004";
export const FOREIGN_EVENT_ID = "01900000-0000-7000-8000-000000000005";
export const UNKNOWN_EVENT_ID = "01900000-0000-7000-8000-000000000006";
export const OLD_EVENT_ID = "01900000-0000-7000-8000-000000000201";
export const KEPT_EVENT_ID = "01900000-0000-7000-8000-000000000202";
export const UNKNOWN_USER_ID = "00000000-0000-7000-8000-000000000999";
export const DAY_MS = 86_400_000;
export const SOON_TOKEN_ID = "01900000-0000-7000-8000-000000000101";
export const LATER_TOKEN_ID = "01900000-0000-7000-8000-000000000102";

export interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

export interface CallInput {
  readonly method: string;
  readonly path: string;
  readonly session?: Session;
  readonly token?: string;
  readonly body?: unknown;
}

export interface EventPage {
  readonly header: string | null;
  readonly items: ReadonlyArray<Record<string, unknown>>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export interface FullToken {
  readonly token: string;
  readonly id: string;
  readonly name: string;
}

export interface SeedEventInput {
  readonly id: string;
  readonly userId: string;
  readonly kind: string;
  readonly subject: string | null;
  readonly createdAt: string;
}

export interface SecurityTestApp {
  readonly filename: string;
  readonly web: ReturnType<typeof createWebHandler>;
  readonly owner: Session;
  readonly ownerId: string;
  readonly call: (input: CallInput) => Promise<Response>;
  readonly login: (username: string, password: string) => Promise<Session>;
  readonly addMember: (input: {
    readonly username: string;
    readonly password: string;
  }) => Promise<string>;
  readonly createFullToken: (input: {
    readonly session: Session;
    readonly userId: string;
    readonly name: string;
    readonly password: string;
  }) => Promise<FullToken>;
  readonly eventsOf: (input: {
    readonly session: Session;
    readonly query?: string;
  }) => Promise<EventPage>;
  readonly seedEvent: (input: SeedEventInput) => Promise<void>;
  readonly runSql: <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) => Promise<A>;
  readonly dispose: () => Promise<void>;
}

export const iso = (milliseconds: number): string =>
  new Date(Math.floor(milliseconds / 1000) * 1000).toISOString().replace(".000Z", "Z");

export const ofKind = (input: {
  readonly items: ReadonlyArray<Record<string, unknown>>;
  readonly kind: string;
}) => input.items.filter((item) => item["kind"] === input.kind);

export const sortText = (values: ReadonlyArray<unknown>): ReadonlyArray<string> =>
  values.map(String).sort((left, right) => left.localeCompare(right));

export const actorOf = (item: Record<string, unknown>) => {
  const actor = asRecord(item["actor"]);
  return { kind: actor["kind"], tokenId: actor["tokenId"], name: actor["name"] };
};

const sessionOf = async (response: Response): Promise<Session> => ({
  cookie: sessionCookie(response),
  csrf: csrfOf(await readJsonObject(response)),
});

export const createSecurityTestApp = async (): Promise<SecurityTestApp> => {
  const filename = join(tmpdir(), `sonar-security-${randomUUID()}.db`);
  const runSql = <A, E>(effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
    Effect.runPromise(Effect.provide(effect, databaseLayer({ filename })));
  await runSql(runMigrations);
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: { apiToken: serverToken },
  });
  const setup = await web.handler(
    jsonRequest("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: ownerPassword },
    }),
  );
  if (setup.status !== 201) throw new Error(`setup answered ${setup.status}`);
  const setupBody = await readJsonObject(setup);
  const owner: Session = { cookie: sessionCookie(setup), csrf: csrfOf(setupBody) };
  const ownerId = String(asRecord(setupBody["user"])["id"]);

  const call = (input: CallInput) =>
    web.handler(
      jsonRequest(input.method, input.path, {
        ...(input.session === undefined
          ? {}
          : { cookie: input.session.cookie, csrf: input.session.csrf }),
        ...(input.token === undefined
          ? {}
          : { headers: { authorization: `Bearer ${input.token}` } }),
        ...(input.body === undefined ? {} : { body: input.body }),
      }),
    );

  const login = async (username: string, password: string): Promise<Session> => {
    const response = await web.handler(
      jsonRequest("POST", "/api/v1/auth/login", { body: { username, password } }),
    );
    if (response.status !== 200) throw new Error(`login answered ${response.status}`);
    return sessionOf(response);
  };

  const addMember = async (input: { readonly username: string; readonly password: string }) => {
    const response = await call({ method: "POST", path: USERS, session: owner, body: input });
    if (response.status !== 201) throw new Error(`member creation answered ${response.status}`);
    return String((await readJsonObject(response))["id"]);
  };

  const createFullToken = async (input: {
    readonly session: Session;
    readonly userId: string;
    readonly name: string;
    readonly password: string;
  }) => {
    const response = await call({
      method: "POST",
      path: TOKENS,
      session: input.session,
      body: {
        name: input.name,
        scope: "full",
        expiresInDays: null,
        currentPassword: input.password,
      },
    });
    if (response.status === 201) {
      const body = await readJsonObject(response);
      const apiToken = asRecord(body["apiToken"]);
      return {
        token: String(body["token"]),
        id: String(apiToken["id"]),
        name: String(apiToken["name"]),
      };
    }
    if (response.status !== 422) throw new Error(`token creation answered ${response.status}`);
    const token = newApiToken();
    const inserted = await runSql(
      insertApiToken({
        userId: input.userId,
        name: input.name,
        scope: "full",
        tokenHash: hashToken(token),
        createdAt: iso(Date.now()),
        expiresAt: null,
      }),
    );
    if (Option.isNone(inserted)) throw new Error("full token insert failed");
    return { token, id: inserted.value.id, name: inserted.value.name };
  };

  const eventsOf = async (input: { readonly session: Session; readonly query?: string }) => {
    const response = await call({
      method: "GET",
      path: `${EVENTS}${input.query ?? ""}`,
      session: input.session,
    });
    if (response.status !== 200) throw new Error(`events answered ${response.status}`);
    const body = await readJsonObject(response);
    return {
      header: response.headers.get("cache-control"),
      items: asStrictRecordArray(body["items"]),
      total: Number(body["total"]),
      limit: Number(body["limit"]),
      offset: Number(body["offset"]),
    };
  };

  const seedEvent = (input: SeedEventInput) =>
    runSql(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO security_events
            (id, user_id, kind, actor_kind, actor_token_id, actor_name, address, subject, created_at)
          VALUES (${input.id}, ${input.userId}, ${input.kind}, 'session', NULL, NULL, NULL,
            ${input.subject}, ${input.createdAt})`;
      }),
    );

  return {
    filename,
    web,
    owner,
    ownerId,
    call,
    login,
    addMember,
    createFullToken,
    eventsOf,
    seedEvent,
    runSql,
    dispose: async () => {
      await web.dispose();
      await rm(filename, { force: true });
      await rm(`${filename}-wal`, { force: true });
      await rm(`${filename}-shm`, { force: true });
    },
  };
};

export const seedAlertFixture = async (input: {
  readonly app: SecurityTestApp;
  readonly memberId: string;
}) => {
  const now = Date.now();
  const moment = iso(now);
  const soon = iso(now + 2 * DAY_MS);
  const later = iso(now + 6 * DAY_MS);
  const eightDays = iso(now + 8 * DAY_MS);
  const expired = iso(now - 3_600_000);
  const events: ReadonlyArray<SeedEventInput> = [
    {
      id: ALERT_CREATED_ID,
      userId: input.app.ownerId,
      kind: "token_created",
      subject: "script",
      createdAt: moment,
    },
    {
      id: ALERT_NEW_ADDRESS_ID,
      userId: input.app.ownerId,
      kind: "token_new_address",
      subject: "script",
      createdAt: moment,
    },
    {
      id: ALERT_REFUSED_ID,
      userId: input.app.ownerId,
      kind: "token_refused_address",
      subject: "script",
      createdAt: moment,
    },
    {
      id: NON_ALERT_ID,
      userId: input.app.ownerId,
      kind: "password_changed",
      subject: null,
      createdAt: moment,
    },
    {
      id: FOREIGN_EVENT_ID,
      userId: input.memberId,
      kind: "token_created",
      subject: "foreign",
      createdAt: moment,
    },
  ];
  for (const event of events) await input.app.seedEvent(event);
  const tokenRows = [
    { id: SOON_TOKEN_ID, name: "soon", expiresAt: soon },
    { id: LATER_TOKEN_ID, name: "later", expiresAt: later },
    { id: "01900000-0000-7000-8000-000000000103", name: "eight", expiresAt: eightDays },
    { id: "01900000-0000-7000-8000-000000000104", name: "expired", expiresAt: expired },
    { id: "01900000-0000-7000-8000-000000000105", name: "forever", expiresAt: null },
  ];
  await input.app.runSql(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const row of tokenRows) {
        yield* sql`
          INSERT INTO api_tokens
            (id, user_id, name, token_hash, scope, created_at, expires_at)
          VALUES (${row.id}, ${input.app.ownerId}, ${row.name}, ${`hash-${row.id}`}, 'read',
            ${moment}, ${row.expiresAt})`;
      }
    }),
  );
  return { moment, soon, later, eightDays, expired };
};
