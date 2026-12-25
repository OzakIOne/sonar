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
    if (path === "/api/v1/qualityprofile") {
      return reply(200, [
        { id: 1, name: "Lossless" },
        { id: 2, name: "Standard" },
      ]);
    }
    if (path === "/api/v1/metadataprofile") {
      return reply(200, [
        { id: 1, name: "Standard" },
        { id: 2, name: "All" },
      ]);
    }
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

    for (const req of [
      { path: "/api/v1/settings/integrations/search", body: { providers: ["deezer"] } },
      {
        path: "/api/v1/settings/integrations/listenbrainz",
        body: {
          apiUrl: "https://api.listenbrainz.org",
          labsUrl: "https://labs.api.listenbrainz.org",
          recommendationsEnabled: false,
        },
      },
      { path: "/api/v1/settings/integrations/lyrics", body: { online: false } },
    ]) {
      const denied = await app.handle(
        call({ session: member, method: "PUT", path: req.path, body: req.body }),
      );
      expect(denied.status).toBe(403);
    }
  });

  test("rejects non-ASCII or control characters in musicbrainzContact", async () => {
    const app = await startApp();
    for (const badContact of ["me@example.org\r\nX-Injected: 1", "moi@exemple.fr €", "a\x00b"]) {
      const response = await app.handle(
        call({
          session: app.session,
          method: "PUT",
          path: "/api/v1/settings/integrations/search",
          body: { providers: ["musicbrainz"], musicbrainzContact: badContact },
        }),
      );
      expect(response.status).toBe(422);
    }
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

  test("Lidarr quality and metadata profiles are probed, saved and cleared without restart", async () => {
    if (lidarr === null) throw new Error("lidarr missing");
    const app = await startApp();
    const saved = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/lidarr",
        body: {
          url: lidarr.url,
          apiKey: LIDARR_KEY,
          qualityProfileId: 2,
          metadataProfileId: 2,
        },
      }),
    );
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({
      lidarr: {
        state: "ok",
        qualityProfileId: 2,
        metadataProfileId: 2,
        qualityProfiles: [
          { id: 1, name: "Lossless" },
          { id: 2, name: "Standard" },
        ],
        metadataProfiles: [
          { id: 1, name: "Standard" },
          { id: 2, name: "All" },
        ],
        profilesPinned: false,
      },
    });

    const resetProfiles = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/lidarr",
        body: { url: lidarr.url, qualityProfileId: 0, metadataProfileId: 0 },
      }),
    );
    expect(await resetProfiles.json()).toMatchObject({
      lidarr: { qualityProfileId: 0, metadataProfileId: 0 },
    });
  });

  test("search, ListenBrainz and lyrics settings apply live without restart and respect env pinning", async () => {
    const app = await startApp();
    const savedSearch = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/search",
        body: { providers: ["musicbrainz"], musicbrainzContact: "owner@example.org" },
      }),
    );
    expect(savedSearch.status).toBe(200);
    expect(await savedSearch.json()).toMatchObject({
      search: {
        providers: ["musicbrainz"],
        musicbrainzContact: "owner@example.org",
        pinned: false,
      },
    });

    const disabledDeezer = await app.handle(
      call({
        session: app.session,
        method: "GET",
        path: "/api/v1/search/remote?provider=deezer&q=daft&types=track",
      }),
    );
    expect(disabledDeezer.status).toBe(503);
    expect(await disabledDeezer.json()).toMatchObject({ code: "provider_disabled" });

    const savedLb = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/listenbrainz",
        body: {
          apiUrl: "http://127.0.0.1:8100",
          labsUrl: "http://127.0.0.1:8101",
          recommendationsEnabled: false,
        },
      }),
    );
    expect(savedLb.status).toBe(200);
    expect(await savedLb.json()).toMatchObject({
      listenbrainz: {
        apiUrl: "http://127.0.0.1:8100",
        labsUrl: "http://127.0.0.1:8101",
        recommendationsEnabled: false,
        pinned: false,
      },
    });

    const recs = await app.handle(
      call({ session: app.session, method: "GET", path: "/api/v1/recommendations" }),
    );
    expect(recs.status).toBe(200);
    expect(await recs.json()).toMatchObject({ state: "empty", reason: "disabled" });

    const badLbUrl = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/listenbrainz",
        body: {
          apiUrl: "http://public.example.com",
          labsUrl: "https://labs.api.listenbrainz.org",
          recommendationsEnabled: true,
        },
      }),
    );
    expect(badLbUrl.status).toBe(422);

    const savedLyrics = await app.handle(
      call({
        session: app.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/lyrics",
        body: { online: false },
      }),
    );
    expect(savedLyrics.status).toBe(200);
    expect(await savedLyrics.json()).toMatchObject({ lyrics: { online: false, pinned: false } });

    const clearedLyrics = await app.handle(
      call({
        session: app.session,
        method: "DELETE",
        path: "/api/v1/settings/integrations/lyrics",
      }),
    );
    expect(await clearedLyrics.json()).toMatchObject({ lyrics: { online: true } });
  });

  test("env-pinned search, ListenBrainz and lyrics settings return 409", async () => {
    const pinnedApp = await startApp({
      searchProviders: ["deezer"],
      recommendationsOffline: true,
      lyricsOffline: true,
    });
    const pinnedSearch = await pinnedApp.handle(
      call({
        session: pinnedApp.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/search",
        body: { providers: ["musicbrainz"] },
      }),
    );
    expect(pinnedSearch.status).toBe(409);
    const pinnedLb = await pinnedApp.handle(
      call({
        session: pinnedApp.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/listenbrainz",
        body: {
          apiUrl: "https://api.listenbrainz.org",
          labsUrl: "https://labs.api.listenbrainz.org",
          recommendationsEnabled: true,
        },
      }),
    );
    expect(pinnedLb.status).toBe(409);
    const pinnedLyrics = await pinnedApp.handle(
      call({
        session: pinnedApp.session,
        method: "PUT",
        path: "/api/v1/settings/integrations/lyrics",
        body: { online: true },
      }),
    );
    expect(pinnedLyrics.status).toBe(409);
  });
});
