import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { hashPassword } from "../auth/password.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { csrfOf, readJsonObject, sessionCookie } from "./test-helpers.ts";

export interface Actor {
  readonly cookie: string;
  readonly csrf: string;
  readonly userId: string;
}

export interface SocialHarness {
  readonly handle: (request: Request) => Promise<Response>;
  readonly host: Actor;
  readonly guest: Actor;
  readonly third: Actor;
  readonly login: (username: string) => Promise<Actor>;
  readonly execute: (statement: string) => Promise<void>;
  readonly dispose: () => Promise<void>;
}

export const trackId = (index: number): string =>
  `00000000-0000-7000-8000-${(0x500 + index).toString(16).padStart(12, "0")}`;

export const MISSING_TRACK = trackId(99);
export const UNKNOWN_TRACK = trackId(98);
export const TRACK_COUNT = 24;

const PASSWORD = "social-password";

const at = "2026-01-01T00:00:00Z";

export const request = (
  method: string,
  path: string,
  options: {
    readonly actor?: Actor;
    readonly csrf?: string | false;
    readonly body?: unknown;
    readonly rawBody?: string;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
): Request => {
  const headers: Record<string, string> = { ...options.headers };
  if (options.body !== undefined || options.rawBody !== undefined) {
    headers["content-type"] = "application/json";
  }
  if (options.actor !== undefined) headers["cookie"] = options.actor.cookie;
  if (options.csrf !== false && method !== "GET") {
    const token = options.csrf ?? options.actor?.csrf;
    if (token !== undefined) headers["x-sonar-csrf"] = token;
  }
  const init: RequestInit = { method, headers };
  if (options.rawBody !== undefined) init.body = options.rawBody;
  else if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://sonar.test${path}`, init);
};

const seed = (filename: string) =>
  Effect.gen(function* () {
    yield* runMigrations;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at)
      VALUES ('00000000-0000-7000-8000-000000000400', 'Album', 'album', ${at}, ${at})`;
    const tracks = [
      ...Array.from({ length: TRACK_COUNT }, (_, index) => ({ id: trackId(index), missing: 0 })),
      { id: MISSING_TRACK, missing: 1 },
    ];
    for (const track of tracks) {
      yield* sql`INSERT INTO tracks (id, title, album_id, duration_ms, path, format, missing, added_at, updated_at)
        VALUES (${track.id}, ${track.id}, '00000000-0000-7000-8000-000000000400', 1000,
                ${`/lib/${track.id}.flac`}, 'flac', ${track.missing}, ${at}, ${at})`;
    }
  }).pipe(Effect.provide(databaseLayer({ filename })));

const seedMembers = (filename: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const passwordHash = yield* hashPassword(PASSWORD);
    for (const member of [
      { id: "00000000-0000-7000-8000-000000000302", username: "guest", displayName: "Invité" },
      { id: "00000000-0000-7000-8000-000000000303", username: "third", displayName: "Tiers" },
    ]) {
      yield* sql`INSERT INTO users (id, username, display_name, password_hash, role, created_at)
        VALUES (${member.id}, ${member.username}, ${member.displayName}, ${passwordHash}, 'member', ${at})`;
    }
  }).pipe(Effect.provide(databaseLayer({ filename })));

const actorFrom = async (response: Response): Promise<Actor> => {
  const body = await readJsonObject(response);
  const user = body["user"];
  const userId =
    typeof user === "object" && user !== null && "id" in user && typeof user.id === "string"
      ? user.id
      : "";
  return { cookie: sessionCookie(response), csrf: csrfOf(body), userId };
};

export const startSocialHarness = async (): Promise<SocialHarness> => {
  const filename = join(tmpdir(), `sonar-social-${randomUUID()}.db`);
  await Effect.runPromise(seed(filename));
  const built = createWebHandler({ filename, secret: "social-secret" });
  const handle = built.handler;
  const setup = await handle(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "host", displayName: "Hôte", password: PASSWORD },
    }),
  );
  const host = await actorFrom(setup);
  await Effect.runPromise(seedMembers(filename));
  const login = async (username: string) =>
    actorFrom(
      await handle(
        request("POST", "/api/v1/auth/login", { body: { username, password: PASSWORD } }),
      ),
    );
  return {
    handle,
    host,
    guest: await login("guest"),
    third: await login("third"),
    login,
    execute: (statement) =>
      Effect.runPromise(
        Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(statement)).pipe(
          Effect.asVoid,
          Effect.provide(databaseLayer({ filename })),
        ),
      ),
    dispose: async () => {
      await built.dispose();
      for (const suffix of ["", "-wal", "-shm"]) await rm(`${filename}${suffix}`, { force: true });
    },
  };
};
