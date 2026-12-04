import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { hashPassword } from "../auth/password.ts";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { insertUser } from "../repositories/users.ts";
import { createWebHandler } from "./app.ts";

const base = join(tmpdir(), `sonar-acquisition-${randomUUID()}`);

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly filename: string;
  readonly cookie: string;
  readonly csrf: string;
}

const readJson = async (response: Response): Promise<Record<string, unknown>> => {
  const parsed: unknown = await response.json();
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("expected an object");
  }
  return Object.fromEntries(Object.entries(parsed));
};

const request = (
  method: string,
  path: string,
  options: {
    cookie?: string;
    csrf?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Request => {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.headers !== undefined) Object.assign(headers, options.headers);
  if (options.cookie !== undefined) headers["cookie"] = options.cookie;
  if (options.csrf !== undefined) headers["x-sonar-csrf"] = options.csrf;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  return new Request(`http://localhost${path}`, init);
};

const makeAudio = (path: string, title: string): Promise<void> =>
  new Promise((resolve, reject) => {
    execFile(
      "ffmpeg",
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1",
        "-c:a",
        "flac",
        "-metadata",
        `title=${title}`,
        "-metadata",
        "artist=QB9",
        "-metadata",
        "album=Nuit Blanche",
        "-y",
        path,
      ],
      (error) => {
        if (error) reject(error);
        else resolve();
      },
    );
  });

const createApp = async (): Promise<TestApp> => {
  const filename = join(base, "sonar.db");
  const inboxDir = join(base, "inbox");
  const libraryDir = join(base, "library");
  const cacheDir = join(base, "cache");
  const providerDir = join(base, "provider");
  await mkdir(inboxDir, { recursive: true });
  await mkdir(libraryDir, { recursive: true });
  await mkdir(cacheDir, { recursive: true });
  await mkdir(providerDir, { recursive: true });

  const first = join(providerDir, "first.flac");
  const second = join(providerDir, "second.flac");
  await makeAudio(first, "Nuit Blanche");
  await makeAudio(second, "Soleil");

  const manifestPath = join(base, "manifest.json");
  await writeFile(
    manifestPath,
    JSON.stringify([
      {
        providerId: "local-1",
        title: "Nuit Blanche",
        artist: "QB9",
        album: "Nuit Blanche",
        durationMs: 1000,
        file: first,
      },
      {
        providerId: "local-2",
        title: "Soleil",
        artist: "QB9",
        album: "Nuit Blanche",
        durationMs: 1000,
        file: second,
      },
    ]),
  );

  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: { inboxDir, libraryDir, cacheDir, acquisitionManifestPath: manifestPath },
  });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const cookies = setup.headers.getSetCookie();
  const cookie =
    (cookies.find((value) => value.startsWith("sonar_session=")) ?? "").split(";")[0] ?? "";
  const body = await readJson(setup);
  return {
    handle: web.handler,
    dispose: web.dispose,
    filename,
    cookie,
    csrf: String(body["csrfToken"]),
  };
};

const waitForRequest = async (
  app: TestApp,
  requestId: string,
): Promise<Record<string, unknown>> => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await app.handle(
      request("GET", `/api/v1/acquisition/requests/${requestId}`, { cookie: app.cookie }),
    );
    const body = await readJson(response);
    if (body["status"] === "done" || body["status"] === "failed" || body["status"] === "canceled") {
      return body;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("acquisition did not finish");
};

describe("acquisition", () => {
  let app: TestApp;

  beforeEach(async () => {
    await rm(base, { recursive: true, force: true });
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        await rm(base, { recursive: true, force: true });
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  });

  const auth = () => ({ cookie: app.cookie });
  const mutate = () => ({ cookie: app.cookie, csrf: app.csrf });

  test("discovers with the local provider", async () => {
    const response = await app.handle(request("GET", "/api/v1/discover/search?q=soleil", auth()));
    const body = await readJson(response);
    expect(body["total"]).toBe(1);
    const item = (body["items"] as ReadonlyArray<Record<string, unknown>>)[0];
    expect(item).toMatchObject({ provider: "local", title: "Soleil" });

    const unavailable = await app.handle(
      request("GET", "/api/v1/discover/search?q=soleil&providers=qobuz", auth()),
    );
    expect(unavailable.status).toBe(503);
  });

  test("acquires a track, imports it and detects duplicates", async () => {
    const created = await app.handle(
      request("POST", "/api/v1/acquisition/requests", {
        ...mutate(),
        body: { provider: "local", providerId: "local-1" },
      }),
    );
    expect(created.status).toBe(202);
    const createdBody = await readJson(created);
    const finished = await waitForRequest(app, String(createdBody["requestId"]));
    expect(finished["status"]).toBe("done");
    const trackId = String(finished["trackId"]);

    const track = await app.handle(request("GET", `/api/v1/tracks/${trackId}`, auth()));
    expect(track.status).toBe(200);
    expect((await readJson(track))["title"]).toBe("Nuit Blanche");

    const duplicate = await app.handle(
      request("POST", "/api/v1/acquisition/requests", {
        ...mutate(),
        body: { provider: "local", providerId: "local-1" },
      }),
    );
    expect(duplicate.status).toBe(200);
    expect(await readJson(duplicate)).toMatchObject({ trackId, errorCode: "duplicate" });
  });

  test("replays an idempotent request without creating a second one", async () => {
    const headers = { "idempotency-key": "test-key-1" };
    const first = await app.handle(
      request("POST", "/api/v1/acquisition/requests", {
        ...mutate(),
        headers,
        body: { provider: "local", providerId: "local-2" },
      }),
    );
    const firstBody = await readJson(first);
    const second = await app.handle(
      request("POST", "/api/v1/acquisition/requests", {
        ...mutate(),
        headers,
        body: { provider: "local", providerId: "local-2" },
      }),
    );
    expect(second.status).toBe(first.status);
    expect((await readJson(second))["requestId"]).toBe(firstBody["requestId"]);

    const listed = await app.handle(request("GET", "/api/v1/acquisition/requests", auth()));
    expect((await readJson(listed))["total"]).toBe(1);
  });

  test("streams from the ephemeral cache and clears it", async () => {
    const remote = await app.handle(request("GET", "/api/v1/stream/remote/local/local-1", auth()));
    expect(remote.status).toBe(200);
    expect((await remote.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const cache = await app.handle(request("GET", "/api/v1/cache", auth()));
    const cacheBody = await readJson(cache);
    expect((cacheBody["items"] as ReadonlyArray<unknown>).length).toBe(1);

    const cleared = await app.handle(request("DELETE", "/api/v1/cache", mutate()));
    expect(cleared.status).toBe(200);
    const after = await app.handle(request("GET", "/api/v1/cache", auth()));
    expect(((await readJson(after))["items"] as ReadonlyArray<unknown>).length).toBe(0);
  });

  test("lists populated cache entries only for the owner", async () => {
    const password = "member-password";
    await Effect.runPromise(
      Effect.gen(function* () {
        const passwordHash = yield* hashPassword(password);
        yield* insertUser({
          id: randomUUID(),
          username: "member",
          displayName: "Member",
          passwordHash,
          role: "member",
          createdAt: "2026-01-01T00:00:00Z",
        });
      }).pipe(Effect.provide(databaseLayer({ filename: app.filename }))),
    );
    const login = await app.handle(
      request("POST", "/api/v1/auth/login", { body: { username: "member", password } }),
    );
    expect(login.status).toBe(200);
    const memberCookie = login.headers
      .getSetCookie()
      .find((value) => value.startsWith("sonar_session="))
      ?.split(";")[0];
    expect(memberCookie).toMatch(/^sonar_session=.+/);

    const remote = await app.handle(request("GET", "/api/v1/stream/remote/local/local-1", auth()));
    expect(remote.status).toBe(200);
    expect((await remote.arrayBuffer()).byteLength).toBeGreaterThan(0);

    const owner = await app.handle(request("GET", "/api/v1/cache", auth()));
    expect(owner.status).toBe(200);
    expect(await readJson(owner)).toMatchObject({
      items: [{ provider: "local", providerId: "local-1" }],
      total: 1,
    });

    const member = await app.handle(
      request("GET", "/api/v1/cache", { cookie: memberCookie ?? "" }),
    );
    expect(member.status).toBe(403);
    expect(await readJson(member)).toMatchObject({ code: "forbidden" });

    const anonymous = await app.handle(request("GET", "/api/v1/cache"));
    expect(anonymous.status).toBe(401);
    expect(await readJson(anonymous)).toMatchObject({ code: "unauthenticated" });
  });

  test("cancels a finished request without corruption", async () => {
    const created = await app.handle(
      request("POST", "/api/v1/acquisition/requests", {
        ...mutate(),
        body: { provider: "local", providerId: "local-1" },
      }),
    );
    const createdBody = await readJson(created);
    await waitForRequest(app, String(createdBody["requestId"]));
    const canceled = await app.handle(
      request(
        "POST",
        `/api/v1/acquisition/requests/${String(createdBody["requestId"])}/cancel`,
        mutate(),
      ),
    );
    expect(canceled.status).toBe(200);
    expect((await readJson(canceled))["status"]).toBe("done");

    const missing = await app.handle(
      request(
        "POST",
        "/api/v1/acquisition/requests/00000000-0000-7000-8000-000000000999/cancel",
        mutate(),
      ),
    );
    expect(missing.status).toBe(404);
  });
});
