import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "../http/app.ts";

const base = join(tmpdir(), `sonar-lidarr-${randomUUID()}`);
const foreignAlbumId = "dcb4a9a5-5a1c-4a49-a1b6-2c9b51b0b4d7";
const foreignArtistId = "b2a1c7c9-3f0e-4f8f-9a22-3d6b3a5f9c11";
const lidarrMonitorTypes = new Set([
  "all",
  "future",
  "missing",
  "existing",
  "latest",
  "first",
  "none",
  "unknown",
]);

const monitorTypeOf = (body: unknown): unknown => {
  if (typeof body !== "object" || body === null) return undefined;
  const addOptions: unknown = Reflect.get(body, "addOptions");
  if (typeof addOptions !== "object" || addOptions === null) return undefined;
  return Reflect.get(addOptions, "monitor");
};

interface LidarrCall {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

const startLidarr = async () => {
  const calls: LidarrCall[] = [];
  const state = {
    artistAdded: false,
    albumMonitored: false,
    filesReady: false,
    importFails: false,
  };
  let url = "";
  const album = () => ({
    id: state.artistAdded ? 7 : 0,
    title: "Nuit Blanche",
    foreignAlbumId,
    foreignArtistId,
    albumType: "album",
    releaseDate: "2024-03-01T00:00:00Z",
    duration: 1000,
    monitored: state.albumMonitored,
    artist: { artistName: "QB9", foreignArtistId },
    statistics: {
      trackCount: 1,
      trackFileCount: state.filesReady && state.artistAdded ? 1 : 0,
    },
  });
  const send = (response: ServerResponse, status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
  const readBody = (request: IncomingMessage) =>
    new Promise<unknown>((resolve) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if (text.length === 0) {
          resolve(null);
          return;
        }
        try {
          resolve(JSON.parse(text));
        } catch {
          resolve(text);
        }
      });
    });
  const server = createServer((request, response) => {
    const raw = request.url ?? "/";
    const parsed = new URL(raw, "http://localhost");
    void readBody(request).then((body) => {
      calls.push({
        method: request.method ?? "GET",
        path: `${parsed.pathname}${parsed.search}`,
        body,
      });
      if (parsed.pathname === "/api/v1/album/lookup") {
        const { statistics: _omittedByLidarr, ...lookedUp } = album();
        send(response, 200, [lookedUp]);
        return;
      }
      if (parsed.pathname === "/api/v1/artist" && request.method === "GET") {
        send(
          response,
          200,
          state.artistAdded ? [{ id: 1, artistName: "QB9", foreignArtistId }] : [],
        );
        return;
      }
      if (parsed.pathname === "/api/v1/artist" && request.method === "POST") {
        if (!lidarrMonitorTypes.has(String(monitorTypeOf(body)))) {
          send(response, 400, { message: "invalid addOptions.monitor" });
          return;
        }
        state.artistAdded = true;
        send(response, 201, { id: 1 });
        return;
      }
      if (parsed.pathname === "/api/v1/system/status") {
        send(response, 200, { appName: "Lidarr", version: "3.1.6.4877" });
        return;
      }
      if (parsed.pathname === "/api/v1/qualityprofile") {
        send(response, 200, [{ id: 1, name: "Any" }]);
        return;
      }
      if (parsed.pathname === "/api/v1/metadataprofile") {
        send(response, 200, [{ id: 1, name: "Standard" }]);
        return;
      }
      if (parsed.pathname === "/api/v1/rootfolder") {
        send(response, 200, [{ id: 1, path: "/data/inbox" }]);
        return;
      }
      if (parsed.pathname === "/api/v1/album" && request.method === "POST") {
        const artist: unknown =
          typeof body === "object" && body !== null ? Reflect.get(body, "artist") : undefined;
        if (!lidarrMonitorTypes.has(String(monitorTypeOf(artist)))) {
          send(response, 400, { message: "invalid artist.addOptions.monitor" });
          return;
        }
        state.artistAdded = true;
        state.albumMonitored = true;
        send(response, 201, album());
        return;
      }
      if (parsed.pathname === "/api/v1/album" && request.method === "GET") {
        send(response, 200, state.artistAdded ? [album()] : []);
        return;
      }
      if (parsed.pathname === "/api/v1/album/7" && request.method === "GET") {
        send(response, 200, album());
        return;
      }
      if (parsed.pathname === "/api/v1/album/7" && request.method === "PUT") {
        state.albumMonitored = true;
        send(response, 202, album());
        return;
      }
      if (parsed.pathname === "/api/v1/queue/details") {
        const failed = state.importFails && parsed.searchParams.get("albumIds") === "7";
        send(
          response,
          200,
          failed
            ? [
                {
                  albumId: 7,
                  status: "completed",
                  trackedDownloadStatus: "warning",
                  trackedDownloadState: "importFailed",
                  errorMessage: null,
                  statusMessages: [
                    {
                      title: "Nuit Blanche.rar",
                      messages: ["Invalid audio file, unsupported extension: '.rar'"],
                    },
                  ],
                },
              ]
            : [],
        );
        return;
      }
      if (parsed.pathname === "/api/v1/command") {
        state.filesReady = !state.importFails;
        send(response, 201, { id: 1 });
        return;
      }
      send(response, 404, { message: `unhandled ${request.method} ${parsed.pathname}` });
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (address !== null && typeof address === "object") url = `http://127.0.0.1:${address.port}`;
      resolve();
    });
  });
  return {
    url: () => url,
    calls,
    failImports: () => {
      state.importFails = true;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
};

const makeAudio = (path: string): Promise<void> =>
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
        "title=Nuit Blanche",
        "-metadata",
        "artist=QB9",
        "-metadata",
        "album=Nuit Blanche",
        "-y",
        path,
      ],
      (error) => (error === null ? resolve() : reject(error)),
    );
  });

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly cookie: string;
  readonly csrf: string;
}

const createApp = async (options: {
  readonly lidarrUrl: string;
  readonly inboxDir: string;
  readonly libraryDir: string;
  readonly cacheDir: string;
}): Promise<TestApp> => {
  const filename = join(base, "sonar.db");
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: {
      inboxDir: options.inboxDir,
      libraryDir: options.libraryDir,
      cacheDir: options.cacheDir,
      dataDir: base,
      lidarrUrl: options.lidarrUrl,
      lidarrApiKey: "lidarr-api-key-for-tests",
      lidarrRootFolder: "/data/inbox",
    },
  });
  const setup = await web.handler(
    new Request("http://localhost/api/v1/auth/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "owner", password: "correct horse" }),
    }),
  );
  const setupBody = (await setup.json()) as { csrfToken?: string };
  const cookie = setup.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  return {
    handle: web.handler,
    dispose: web.dispose,
    cookie,
    csrf: setupBody.csrfToken ?? "",
  };
};

const request = (app: TestApp, method: string, path: string, body?: unknown): Request => {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    cookie: app.cookie,
    "x-sonar-csrf": app.csrf,
  };
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  return new Request(`http://localhost${path}`, init);
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe("lidarr acquisition provider", () => {
  let app: TestApp | null = null;
  let lidarr: Awaited<ReturnType<typeof startLidarr>> | null = null;

  beforeEach(async () => {
    await mkdir(join(base, "inbox"), { recursive: true });
    await mkdir(join(base, "library"), { recursive: true });
    await mkdir(join(base, "cache"), { recursive: true });
    lidarr = await startLidarr();
    app = await createApp({
      lidarrUrl: lidarr.url(),
      inboxDir: join(base, "inbox"),
      libraryDir: join(base, "library"),
      cacheDir: join(base, "cache"),
    });
  });

  afterEach(async () => {
    if (app !== null) await app.dispose();
    app = null;
    if (lidarr !== null) await lidarr.close();
    lidarr = null;
    await rm(base, { recursive: true, force: true });
  });

  test("discover returns Lidarr albums as provider results", async () => {
    if (app === null) throw new Error("app missing");
    const response = await app.handle(
      request(app, "GET", "/api/v1/discover/search?q=QB9&providers=lidarr"),
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      items: ReadonlyArray<{ provider: string; providerId: string; artist: string; title: string }>;
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]?.provider).toBe("lidarr");
    expect(body.items[0]?.providerId).toBe(foreignAlbumId);
    expect(body.items[0]?.artist).toBe("QB9");
    expect(body.items[0]?.title).toBe("Nuit Blanche");
  });

  test("request adds the album with its artist, searches, and imports", async () => {
    if (app === null) throw new Error("app missing");
    if (lidarr === null) throw new Error("lidarr missing");
    await makeAudio(join(base, "inbox", "01 Nuit Blanche.flac"));
    const created = await app.handle(
      request(app, "POST", "/api/v1/acquisition/requests", {
        provider: "lidarr",
        providerId: foreignAlbumId,
      }),
    );
    expect(created.status).toBe(202);
    const createdBody = (await created.json()) as { requestId: string };
    let status = "queued";
    let trackId: string | null = null;
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const polled = await app.handle(
        request(app, "GET", `/api/v1/acquisition/requests/${createdBody.requestId}`),
      );
      const body = (await polled.json()) as { status: string; trackId: string | null };
      status = body.status;
      trackId = body.trackId;
      if (status === "done" || status === "failed" || status === "canceled") break;
      await sleep(50);
    }
    expect(status).toBe("done");
    expect(trackId).not.toBeNull();
    const albumAdd = lidarr.calls.find(
      (call) => call.method === "POST" && call.path === "/api/v1/album",
    );
    expect(albumAdd).toBeDefined();
    const albumBody = albumAdd?.body as {
      foreignAlbumId?: string;
      monitored?: boolean;
      artist?: {
        foreignArtistId?: string;
        rootFolderPath?: string;
        addOptions?: { monitor?: string; albumsToMonitor?: ReadonlyArray<string> };
      };
    };
    expect(albumBody.foreignAlbumId).toBe(foreignAlbumId);
    expect(albumBody.monitored).toBe(true);
    expect(albumBody.artist?.foreignArtistId).toBe(foreignArtistId);
    expect(albumBody.artist?.rootFolderPath).toBe("/data/inbox");
    expect(albumBody.artist?.addOptions?.monitor).toBe("existing");
    expect(albumBody.artist?.addOptions?.albumsToMonitor).toEqual([foreignAlbumId]);
    const search = lidarr.calls.find(
      (call) => call.method === "POST" && call.path === "/api/v1/command",
    );
    const searchBody = search?.body as { name?: string; albumIds?: ReadonlyArray<number> };
    expect(searchBody.name).toBe("AlbumSearch");
    expect(searchBody.albumIds).toEqual([7]);
  });

  test("request fails at once with Lidarr's reason when the import fails", async () => {
    if (app === null) throw new Error("app missing");
    if (lidarr === null) throw new Error("lidarr missing");
    lidarr.failImports();
    const created = await app.handle(
      request(app, "POST", "/api/v1/acquisition/requests", {
        provider: "lidarr",
        providerId: foreignAlbumId,
      }),
    );
    expect(created.status).toBe(202);
    const createdBody = (await created.json()) as { requestId: string; jobId: string };
    let body = { status: "queued", errorCode: null as string | null };
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const polled = await app.handle(
        request(app, "GET", `/api/v1/acquisition/requests/${createdBody.requestId}`),
      );
      body = (await polled.json()) as typeof body;
      if (body.status === "done" || body.status === "failed" || body.status === "canceled") break;
      await sleep(50);
    }
    expect(body).toMatchObject({ status: "failed", errorCode: "import_failed" });
    const job = await app.handle(request(app, "GET", `/api/v1/jobs/${createdBody.jobId}`));
    expect(await job.json()).toMatchObject({
      state: "failed",
      errorCode: "import_failed",
      message: "Invalid audio file, unsupported extension: '.rar'",
    });
  });

  test("owner reads the Lidarr status without its key", async () => {
    if (app === null) throw new Error("app missing");
    if (lidarr === null) throw new Error("lidarr missing");
    const response = await app.handle(request(app, "GET", "/api/v1/settings/integrations"));
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain("lidarr-api-key-for-tests");
    expect(JSON.parse(text)).toEqual({
      lidarr: {
        state: "ok",
        url: `${lidarr.url()}/`,
        version: "3.1.6.4877",
        rootFolder: "/data/inbox",
        detail: null,
        pinned: true,
        qualityProfileId: 0,
        metadataProfileId: 0,
        qualityProfiles: [{ id: 1, name: "Any" }],
        metadataProfiles: [{ id: 1, name: "Standard" }],
        profilesPinned: false,
      },
      lastfm: { configured: false, pinned: false },
      discogs: { configured: false, pinned: false },
      search: {
        providers: ["deezer", "musicbrainz"],
        musicbrainzContact: "",
        pinned: false,
      },
      listenbrainz: {
        apiUrl: "https://api.listenbrainz.org",
        labsUrl: "https://labs.api.listenbrainz.org",
        recommendationsEnabled: true,
        pinned: false,
      },
      lyrics: { online: true, pinned: false },
    });
  });

  test("a member cannot read the integration status", async () => {
    if (app === null) throw new Error("app missing");
    const created = await app.handle(
      request(app, "POST", "/api/v1/users", { username: "lea", password: "member password" }),
    );
    expect(created.status).toBe(201);
    const login = await app.handle(
      new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "lea", password: "member password" }),
      }),
    );
    const cookie = login.headers.getSetCookie()[0]?.split(";")[0] ?? "";
    const response = await app.handle(
      new Request("http://localhost/api/v1/settings/integrations", { headers: { cookie } }),
    );
    expect(response.status).toBe(403);
  });

  test("status reports an unreachable Lidarr instead of failing", async () => {
    if (app === null) throw new Error("app missing");
    if (lidarr === null) throw new Error("lidarr missing");
    await lidarr.close();
    lidarr = null;
    const response = await app.handle(request(app, "GET", "/api/v1/settings/integrations"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      lidarr: { state: "unreachable", version: null, detail: "Lidarr is unreachable" },
    });
  });

  test("provider is rejected when Lidarr is not configured", async () => {
    if (app === null) throw new Error("app missing");
    const filename = join(base, "plain.db");
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    const plain = createWebHandler({ filename, secret: "test-secret" });
    const setup = await plain.handler(
      new Request("http://localhost/api/v1/auth/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "owner", password: "correct horse" }),
      }),
    );
    const setupBody = (await setup.json()) as { csrfToken?: string };
    const cookie = setup.headers.getSetCookie()[0]?.split(";")[0] ?? "";
    const response = await plain.handler(
      new Request("http://localhost/api/v1/discover/search?q=QB9&providers=lidarr", {
        headers: { cookie },
      }),
    );
    expect(response.status).toBe(503);
    expect(setupBody.csrfToken).not.toBeUndefined();
    const status = await plain.handler(
      new Request("http://localhost/api/v1/settings/integrations", { headers: { cookie } }),
    );
    expect(await status.json()).toEqual({
      lidarr: {
        state: "unconfigured",
        url: null,
        version: null,
        rootFolder: null,
        detail: null,
        pinned: false,
        qualityProfileId: 0,
        metadataProfileId: 0,
        qualityProfiles: [],
        metadataProfiles: [],
        profilesPinned: false,
      },
      lastfm: { configured: false, pinned: false },
      discogs: { configured: false, pinned: false },
      search: {
        providers: ["deezer", "musicbrainz"],
        musicbrainzContact: "",
        pinned: false,
      },
      listenbrainz: {
        apiUrl: "https://api.listenbrainz.org",
        labsUrl: "https://labs.api.listenbrainz.org",
        recommendationsEnabled: true,
        pinned: false,
      },
      lyrics: { online: true, pinned: false },
    });
    await plain.dispose();
  });
});
