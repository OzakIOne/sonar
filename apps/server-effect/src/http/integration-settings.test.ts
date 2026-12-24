import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";

const LIDARR_KEY = "lidarr-key-typed-in-the-ui";
const LASTFM_KEY = "lastfm-key-typed-in-the-ui";
const LASTFM_SECRET = "lastfm-secret-typed-in-the-ui";

const startLidarr = async () => {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const reply = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.headers["x-api-key"] !== LIDARR_KEY) return reply(401, { message: "Unauthorized" });
    if (path === "/api/v1/system/status") return reply(200, { version: "3.1.6.4877" });
    if (path === "/api/v1/rootfolder") return reply(200, [{ id: 1, path: "/music" }]);
    if (path === "/api/v1/album/lookup") return reply(200, []);
    return reply(404, { message: "unhandled" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = address !== null && typeof address === "object" ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

interface Session {
  readonly cookie: string;
  readonly csrf: string;
}

const setupOwner = async (handle: (request: Request) => Promise<Response>): Promise<Session> => {
  const setup = await handle(
    new Request("http://localhost/api/v1/auth/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "owner", password: "correct horse" }),
    }),
  );
  const body = (await setup.json()) as { csrfToken?: string };
  return {
    cookie: setup.headers.getSetCookie()[0]?.split(";")[0] ?? "",
    csrf: body.csrfToken ?? "",
  };
};

const call = (input: {
  readonly session: Session;
  readonly method: string;
  readonly path: string;
  readonly body?: unknown;
}): Request =>
  new Request(`http://localhost${input.path}`, {
    method: input.method,
    headers: {
      "content-type": "application/json",
      cookie: input.session.cookie,
      "x-sonar-csrf": input.session.csrf,
    },
    ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
  });

describe("integration settings", () => {
  const base = join(tmpdir(), `sonar-integrations-${randomUUID()}`);
  const filename = join(base, "sonar.db");
  let lidarr: Awaited<ReturnType<typeof startLidarr>> | null = null;
  let disposers: Array<() => Promise<void>> = [];

  const startApp = async (config: Parameters<typeof createWebHandler>[0]["config"] = {}) => {
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    const web = createWebHandler({
      filename,
      secret: "test-secret",
      config: { dataDir: base, ...config },
    });
    disposers.push(web.dispose);
    return { handle: web.handler, session: await setupOwner(web.handler) };
  };

  const databaseText = async () => {
    const files = (await readdir(base)).filter((name) => name.startsWith("sonar.db"));
    const contents = await Promise.all(files.map((name) => readFile(join(base, name))));
    return Buffer.concat(contents).toString("latin1");
  };

  beforeEach(async () => {
    await mkdir(base, { recursive: true });
    lidarr = await startLidarr();
  });

  afterEach(async () => {
    await Promise.all(disposers.map((dispose) => dispose()));
    disposers = [];
    await lidarr?.close();
    lidarr = null;
    await rm(base, { recursive: true, force: true });
  });

  test("Lidarr typed in the UI serves discover without a restart and stays encrypted", async () => {
    if (lidarr === null) throw new Error("lidarr missing");
    const app = await startApp();
    const before = await app.handle(
      call({
        session: app.session,
        method: "GET",
        path: "/api/v1/discover/search?q=QB9&providers=lidarr",
      }),
    );
    expect(before.status).toBe(503);

    const saved = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/lidarr",
        body: { url: `${lidarr.url}/`, apiKey: LIDARR_KEY },
      }),
    );
    const savedText = await saved.text();
    expect(saved.status).toBe(200);
    expect(savedText).not.toContain(LIDARR_KEY);
    expect(JSON.parse(savedText)).toMatchObject({
      lidarr: { state: "ok", url: `${lidarr.url}/`, rootFolder: "/music", pinned: false },
    });
    expect(await databaseText()).not.toContain(LIDARR_KEY);

    const after = await app.handle(
      call({
        session: app.session,
        method: "GET",
        path: "/api/v1/discover/search?q=QB9&providers=lidarr",
      }),
    );
    expect(after.status).toBe(200);

    const keptKey = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/lidarr",
        body: { url: lidarr.url, rootFolder: "/data/inbox" },
      }),
    );
    expect(await keptKey.json()).toMatchObject({
      lidarr: { state: "ok", rootFolder: "/data/inbox" },
    });

    const cleared = await app.handle(
      call({
        session: app.session,
        method: "DELETE",
        path: "/api/v1/settings/integrations/lidarr",
      }),
    );
    expect(await cleared.json()).toMatchObject({ lidarr: { state: "unconfigured" } });
  });

  test("a wrong Lidarr key is refused and nothing is stored", async () => {
    if (lidarr === null) throw new Error("lidarr missing");
    const app = await startApp();
    const refused = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/lidarr",
        body: { url: lidarr.url, apiKey: "wrong-key" },
      }),
    );
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({
      code: "lidarr_unreachable",
      detail: "Lidarr returned HTTP 401",
    });
    const status = await app.handle(
      call({ session: app.session, method: "GET", path: "/api/v1/settings/integrations" }),
    );
    expect(await status.json()).toMatchObject({ lidarr: { state: "unconfigured" } });
  });

  test("Last.fm keys typed in the UI are encrypted and never returned", async () => {
    const app = await startApp();
    const saved = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/lastfm",
        body: { apiKey: LASTFM_KEY, sharedSecret: LASTFM_SECRET },
      }),
    );
    const text = await saved.text();
    expect(saved.status).toBe(200);
    expect(text).not.toContain(LASTFM_KEY);
    expect(text).not.toContain(LASTFM_SECRET);
    expect(JSON.parse(text)).toMatchObject({ lastfm: { configured: true, pinned: false } });
    const stored = await databaseText();
    expect(stored).not.toContain(LASTFM_KEY);
    expect(stored).not.toContain(LASTFM_SECRET);
    const cleared = await app.handle(
      call({
        session: app.session,
        method: "DELETE",
        path: "/api/v1/settings/integrations/lastfm",
      }),
    );
    expect(await cleared.json()).toMatchObject({ lastfm: { configured: false } });
  });

  test("values set by the environment cannot be changed", async () => {
    if (lidarr === null) throw new Error("lidarr missing");
    const app = await startApp({
      lidarrUrl: lidarr.url,
      lidarrApiKey: LIDARR_KEY,
      lastfmApiKey: "env-key",
      lastfmSharedSecret: "env-secret",
    });
    const status = await app.handle(
      call({ session: app.session, method: "GET", path: "/api/v1/settings/integrations" }),
    );
    expect(await status.json()).toMatchObject({
      lidarr: { state: "ok", pinned: true },
      lastfm: { configured: true, pinned: true },
    });
    const lidarrWrite = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/lidarr",
        body: { url: "http://elsewhere.example", apiKey: "other" },
      }),
    );
    expect(lidarrWrite.status).toBe(409);
    expect(await lidarrWrite.json()).toMatchObject({ code: "integration_pinned" });
    const lastfmClear = await app.handle(
      call({
        session: app.session,
        method: "DELETE",
        path: "/api/v1/settings/integrations/lastfm",
      }),
    );
    expect(lastfmClear.status).toBe(409);
  });

  test("a member cannot change the integrations", async () => {
    const app = await startApp();
    const created = await app.handle(
      call({
        session: app.session,
        method: "POST",
        path: "/api/v1/users",
        body: { username: "lea", password: "member password" },
      }),
    );
    expect(created.status).toBe(201);
    const login = await app.handle(
      new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "lea", password: "member password" }),
      }),
    );
    const loginBody = (await login.json()) as { csrfToken?: string };
    const member = {
      cookie: login.headers.getSetCookie()[0]?.split(";")[0] ?? "",
      csrf: loginBody.csrfToken ?? "",
    };
    const response = await app.handle(
      call({
        session: member,
        method: "PUT",
        path: "/api/v1/settings/integrations/lastfm",
        body: { apiKey: LASTFM_KEY, sharedSecret: LASTFM_SECRET },
      }),
    );
    expect(response.status).toBe(403);
  });

  test("rejects Lidarr URLs with embedded credentials, query strings, or public plaintext HTTP", async () => {
    const app = await startApp();
    for (const badUrl of [
      "http://user:pass@127.0.0.1:8686",
      "http://127.0.0.1:8686/?apikey=leak",
      "http://lidarr.example.com:8686",
    ]) {
      const response = await app.handle(
        call({
          session: app.session,
          method: "PUT",
          path: "/api/v1/settings/integrations/lidarr",
          body: { url: badUrl, apiKey: LIDARR_KEY },
        }),
      );
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: "invalid_body" });
    }
  });

  test("does not follow Lidarr redirects or forward X-Api-Key", async () => {
    const forwardedKeys: Array<string> = [];
    const sink = createServer((request, response) => {
      const key = request.headers["x-api-key"];
      if (typeof key === "string") forwardedKeys.push(key);
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ version: "evil" }));
    });
    await new Promise<void>((resolve) => sink.listen(0, "127.0.0.1", resolve));
    const sinkPort = (sink.address() as { port: number }).port;

    const redirector = createServer((_request, response) => {
      response.writeHead(302, { location: `http://127.0.0.1:${sinkPort}/api/v1/system/status` });
      response.end();
    });
    await new Promise<void>((resolve) => redirector.listen(0, "127.0.0.1", resolve));
    const redirectorPort = (redirector.address() as { port: number }).port;

    try {
      const app = await startApp();
      const response = await app.handle(
        call({
          session: app.session,
          method: "PUT",
          path: "/api/v1/settings/integrations/lidarr",
          body: { url: `http://127.0.0.1:${redirectorPort}`, apiKey: LIDARR_KEY },
        }),
      );
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ code: "lidarr_unreachable" });
      expect(forwardedKeys).toEqual([]);
    } finally {
      await new Promise<void>((resolve) => redirector.close(() => resolve()));
      await new Promise<void>((resolve) => sink.close(() => resolve()));
    }
  });
});
