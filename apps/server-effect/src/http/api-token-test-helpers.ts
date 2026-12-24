import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeHttpPlatform, NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServer } from "effect/http";
import { IpNetwork } from "effect/net";
import { SqlClient } from "effect/sql";
import { expect } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { withAppServices } from "./app.ts";
import { asRecordOrEmpty, csrfOf, sessionCookie } from "./test-helpers.ts";

export const TOKENS = "/api/v1/settings/api-tokens";
export const SERVER_TOKEN = "security-server-token-0123456789abcdef";

export interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

interface RequestInput {
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
  readonly cookie?: string;
  readonly csrf?: string;
  readonly token?: string;
  readonly address?: string;
}

export type RequestFn = (input: RequestInput) => Promise<Response>;

export const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

export const requestAt =
  (baseUrl: string): RequestFn =>
  async (input) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (input.cookie !== undefined) headers["cookie"] = input.cookie;
    if (input.csrf !== undefined) headers["x-sonar-csrf"] = input.csrf;
    if (input.token !== undefined) headers["authorization"] = `Bearer ${input.token}`;
    if (input.address !== undefined) headers["x-forwarded-for"] = input.address;
    const init: RequestInit = { method: input.method, headers };
    if (input.body !== undefined) init.body = JSON.stringify(input.body);
    return fetch(`${baseUrl}${input.path}`, init);
  };

export const withServer = async <A>(
  run: (context: { baseUrl: string; filename: string }) => Promise<A>,
) => {
  const base = join(tmpdir(), `sonar-token-security-${randomUUID()}`);
  const filename = join(base, "sonar.db");
  await mkdir(join(base, "library"), { recursive: true });
  await mkdir(join(base, "inbox"), { recursive: true });
  await mkdir(join(base, "cache"), { recursive: true });
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const served = HttpRouter.serve(
    withAppServices({
      filename,
      secret: "test-secret",
      config: {
        apiToken: SERVER_TOKEN,
        trustedProxies: [IpNetwork.fromStringUnsafe("127.0.0.1/32")],
        libraryDir: join(base, "library"),
        inboxDir: join(base, "inbox"),
        cacheDir: join(base, "cache"),
      },
    }),
  ).pipe(
    Layer.provideMerge(NodeHttpServer.layer(() => createServer(), { port: 0, host: "127.0.0.1" })),
    Layer.provide(NodeHttpPlatform.layer),
    Layer.provide(HttpRouter.disableLogger),
  );
  try {
    return await Effect.runPromise(
      HttpServer.addressFormattedWith((baseUrl) =>
        Effect.promise(() => run({ baseUrl, filename })),
      ).pipe(Effect.provide(served)),
    );
  } finally {
    await rm(base, { recursive: true, force: true });
  }
};

export const runSql = <A, E>(filename: string, effect: Effect.Effect<A, E, SqlClient.SqlClient>) =>
  Effect.runPromise(Effect.provide(effect, databaseLayer({ filename })));

export const sessionOf = async (response: Response): Promise<Session> => {
  const body = asRecordOrEmpty(await response.json());
  return { cookie: sessionCookie(response), csrf: csrfOf(body) };
};

export const setupOwner = async (request: RequestFn): Promise<Session> => {
  const response = await request({
    method: "POST",
    path: "/api/v1/auth/setup",
    body: { username: "owner", password: "correct horse" },
    address: "192.0.2.1",
  });
  expect(response.status).toBe(201);
  return sessionOf(response);
};

export const createWithSession = async (input: {
  readonly request: RequestFn;
  readonly session: Session;
  readonly body: Record<string, unknown>;
  readonly address?: string;
}) => {
  const response = await input.request({
    method: "POST",
    path: TOKENS,
    cookie: input.session.cookie,
    csrf: input.session.csrf,
    body: { name: "script", scope: "read", expiresInDays: 30, ...input.body },
    address: input.address ?? "192.0.2.10",
  });
  const body = asRecordOrEmpty(await response.json());
  return {
    response,
    body,
    token: textOf(body["token"]),
    apiToken: asRecordOrEmpty(body["apiToken"]),
  };
};

export const createWithToken = async (input: {
  readonly request: RequestFn;
  readonly token: string;
  readonly body: Record<string, unknown>;
  readonly address?: string;
}) => {
  const response = await input.request({
    method: "POST",
    path: TOKENS,
    token: input.token,
    body: { name: "child", scope: "read", expiresInDays: 30, ...input.body },
    address: input.address ?? "192.0.2.11",
  });
  const body = asRecordOrEmpty(await response.json());
  return {
    response,
    body,
    token: textOf(body["token"]),
    apiToken: asRecordOrEmpty(body["apiToken"]),
  };
};

export const tokenPath = (tokenId: unknown) => `${TOKENS}/${String(tokenId)}`;
