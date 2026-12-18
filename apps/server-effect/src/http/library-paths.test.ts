import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import {
  jsonRequest as request,
  readJsonObject as readJson,
  sessionCookie,
} from "./test-helpers.ts";

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly cookie: string;
  readonly csrf: string;
  readonly root: string;
}

const createApp = async (): Promise<TestApp> => {
  const root = await mkdtemp(join(tmpdir(), `sonar-library-paths-${randomUUID()}-`));
  const filename = join(root, "sonar.db");
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: { inboxDir: join(root, "inbox"), libraryDir: join(root, "library") },
  });
  const setup = await web.handler(
    request("POST", "/api/v1/auth/setup", {
      body: { username: "owner", password: "correct horse" },
    }),
  );
  const body = await readJson(setup);
  return {
    handle: web.handler,
    dispose: web.dispose,
    cookie: sessionCookie(setup),
    csrf: String(body["csrfToken"]),
    root,
  };
};

describe("library paths HTTP API", () => {
  let app: TestApp;

  beforeEach(async () => {
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    await rm(app.root, { recursive: true, force: true });
  });

  test("reads and updates the inbox and library folders as the owner", async () => {
    const anonymous = await app.handle(request("GET", "/api/v1/library/paths"));
    expect(anonymous.status).toBe(401);

    const initial = await app.handle(
      request("GET", "/api/v1/library/paths", { cookie: app.cookie }),
    );
    expect(initial.status).toBe(200);
    expect(await readJson(initial)).toEqual({
      inboxDir: join(app.root, "inbox"),
      libraryDir: join(app.root, "library"),
      folders: [],
      pinned: { inboxDir: false, libraryDir: false, folders: false },
    });

    const diskF = join(app.root, "f", "Musique");
    await mkdir(diskF, { recursive: true });
    const gone = join(app.root, "g", "Musique");
    const updated = await app.handle(
      request("PUT", "/api/v1/library/paths", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { inboxDir: join(app.root, "downloads"), folders: [diskF] },
      }),
    );
    expect(updated.status).toBe(200);
    expect(await readJson(updated)).toMatchObject({
      inboxDir: join(app.root, "downloads"),
      folders: [{ path: diskF, available: true }],
    });

    const missing = await app.handle(
      request("PUT", "/api/v1/library/paths", {
        cookie: app.cookie,
        csrf: app.csrf,
        body: { folders: [diskF, gone] },
      }),
    );
    expect(missing.status).toBe(422);
    expect(await readJson(missing)).toMatchObject({ code: "path_not_found" });

    const noCsrf = await app.handle(
      request("PUT", "/api/v1/library/paths", { cookie: app.cookie, body: { folders: [] } }),
    );
    expect(noCsrf.status).toBe(403);
  });
});
