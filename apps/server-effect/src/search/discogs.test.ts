import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "../http/app.ts";

const DISCOGS_TOKEN = "discogs-personal-token-secret-123";

interface RecordedCall {
  readonly path: string;
  readonly authorization: string | undefined;
  readonly userAgent: string | undefined;
}

const startFakeDiscogs = async () => {
  const calls: Array<RecordedCall> = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    calls.push({
      path,
      authorization: req.headers.authorization,
      userAgent: req.headers["user-agent"],
    });
    if (req.headers.authorization !== `Discogs token=${DISCOGS_TOKEN}`) {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "You must authenticate to access this resource." }));
      return;
    }
    const url = new URL(path, "http://localhost");
    const type = url.searchParams.get("type");
    if (type === "artist") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          results: [
            {
              id: 1289,
              type: "artist",
              title: "Daft Punk (2)",
              uri: "/artist/1289-Daft-Punk",
              thumb: "https://i.discogs.com/spacer.gif",
              cover_image: "https://i.discogs.com/daft.jpg",
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        results: [
          {
            id: 26647,
            type: "master",
            title: "Daft Punk - Discovery",
            uri: "/master/26647-Daft-Punk-Discovery",
            year: "2001",
            genre: ["Electronic"],
            style: ["House", "French House"],
            label: ["Virgin"],
            format: ["Vinyl", "LP", "Album"],
            country: "France",
            cover_image: "https://i.discogs.com/discovery.jpg",
          },
          {
            id: 26629,
            type: "master",
            title: "Daft Punk - Homework",
            uri: "/master/26629-Daft-Punk-Homework",
            year: 1997,
            genre: ["Electronic"],
            style: ["House"],
            label: ["Soma"],
            format: ["CD"],
            country: "UK",
            cover_image: "https://st.discogs.com/abc/spacer.gif",
            thumb: "https://st.discogs.com/abc/spacer.gif",
          },
        ],
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = address !== null && typeof address === "object" ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

describe("Discogs integration", () => {
  const base = join(tmpdir(), `sonar-discogs-${randomUUID()}`);
  const filename = join(base, "sonar.db");
  let discogs: Awaited<ReturnType<typeof startFakeDiscogs>> | null = null;
  let disposers: Array<() => Promise<void>> = [];

  const openApp = async (config: Parameters<typeof createWebHandler>[0]["config"] = {}) => {
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* runMigrations;
        const sql = yield* SqlClient.SqlClient;
        const now = "2026-01-01T00:00:00Z";
        yield* sql`INSERT OR IGNORE INTO artists (id, name, sort_name, added_at, updated_at)
          VALUES ('00000000-0000-4000-8000-000000000001', 'Daft Punk', 'Daft Punk', ${now}, ${now})`;
        yield* sql`INSERT OR IGNORE INTO albums (id, title, sort_title, year, release_type, added_at, updated_at)
          VALUES ('00000000-0000-4000-8000-000000000002', 'Discovery', 'Discovery', 2001, 'album', ${now}, ${now})`;
        yield* sql`INSERT OR IGNORE INTO album_artists (album_id, artist_id, position, role)
          VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 0, 'primary')`;
      }).pipe(Effect.provide(databaseLayer({ filename }))),
    );
    const web = createWebHandler({
      filename,
      secret: "test-secret",
      config: {
        dataDir: base,
        discogsApiUrl: discogs?.url ?? "http://127.0.0.1:1",
        ...config,
      },
    });
    disposers.push(web.dispose);
    const setup = await web.handler(
      new Request("http://localhost/api/v1/auth/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "owner", password: "correct horse" }),
      }),
    );
    const body = (await setup.json()) as { csrfToken?: string };
    return {
      handle: web.handler,
      cookie: setup.headers.getSetCookie()[0]?.split(";")[0] ?? "",
      csrf: body.csrfToken ?? "",
    };
  };

  const databaseText = async () => {
    const files = (await readdir(base)).filter((name) => name.startsWith("sonar.db"));
    const contents = await Promise.all(files.map((name) => readFile(join(base, name))));
    return Buffer.concat(contents).toString("latin1");
  };

  beforeEach(async () => {
    await mkdir(base, { recursive: true });
    discogs = await startFakeDiscogs();
  });

  afterEach(async () => {
    await Promise.all(disposers.map((dispose) => dispose()));
    disposers = [];
    await discogs?.close();
    discogs = null;
    await rm(base, { recursive: true, force: true });
  });

  test("saving an encrypted Discogs token enables remote search and discovery without restart", async () => {
    const app = await openApp();
    const before = await app.handle(
      new Request("http://localhost/api/v1/discover/discogs?style=French%20House", {
        headers: { cookie: app.cookie },
      }),
    );
    expect(before.status).toBe(503);

    const saved = await app.handle(
      new Request("http://localhost/api/v1/settings/integrations/discogs", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          cookie: app.cookie,
          "x-sonar-csrf": app.csrf,
        },
        body: JSON.stringify({ token: DISCOGS_TOKEN }),
      }),
    );
    const savedText = await saved.text();
    expect(saved.status).toBe(200);
    expect(savedText).not.toContain(DISCOGS_TOKEN);
    expect(JSON.parse(savedText)).toMatchObject({
      discogs: { configured: true, pinned: false },
      search: { providers: ["deezer", "musicbrainz", "discogs"] },
    });
    expect(await databaseText()).not.toContain(DISCOGS_TOKEN);

    const remote = await app.handle(
      new Request("http://localhost/api/v1/search/remote?q=daft%20punk&provider=discogs&limit=5", {
        headers: { cookie: app.cookie },
      }),
    );
    expect(remote.status).toBe(200);
    const remoteBody = (await remote.json()) as {
      provider: string;
      albums: ReadonlyArray<{
        title: string;
        artists: ReadonlyArray<string>;
        year: number | null;
        ownedId: string | null;
        coverUrl: string | null;
        url: string;
      }>;
      artists: ReadonlyArray<{ name: string; ownedId: string | null }>;
    };
    expect(remoteBody.provider).toBe("discogs");
    expect(remoteBody.albums).toEqual([
      expect.objectContaining({
        title: "Discovery",
        artists: ["Daft Punk"],
        year: 2001,
        ownedId: "00000000-0000-4000-8000-000000000002",
        coverUrl: "https://i.discogs.com/discovery.jpg",
        url: "https://www.discogs.com/master/26647-Daft-Punk-Discovery",
      }),
      expect.objectContaining({
        title: "Homework",
        artists: ["Daft Punk"],
        year: 1997,
        ownedId: null,
        coverUrl: null,
      }),
    ]);
    expect(remoteBody.artists).toEqual([
      expect.objectContaining({
        name: "Daft Punk",
        ownedId: "00000000-0000-4000-8000-000000000001",
      }),
    ]);

    const explored = await app.handle(
      new Request(
        "http://localhost/api/v1/discover/discogs?genre=Electronic&style=French%20House&year=2001&label=Virgin",
        { headers: { cookie: app.cookie } },
      ),
    );
    expect(explored.status).toBe(200);
    const exploredBody = (await explored.json()) as {
      items: ReadonlyArray<{
        id: string;
        title: string;
        styles: ReadonlyArray<string>;
        label: string | null;
        ownedId: string | null;
      }>;
    };
    expect(exploredBody.items[0]).toMatchObject({
      id: "26647",
      title: "Discovery",
      styles: ["House", "French House"],
      label: "Virgin",
      ownedId: "00000000-0000-4000-8000-000000000002",
    });
    expect(discogs?.calls.some((call) => call.path.includes("style=French+House"))).toBe(true);
    expect(
      discogs?.calls.every((call) => call.authorization === `Discogs token=${DISCOGS_TOKEN}`),
    ).toBe(true);

    const cleared = await app.handle(
      new Request("http://localhost/api/v1/settings/integrations/discogs", {
        method: "DELETE",
        headers: { cookie: app.cookie, "x-sonar-csrf": app.csrf },
      }),
    );
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toMatchObject({
      discogs: { configured: false, pinned: false },
    });
  });

  test("validates discover filters and rejects anonymous callers", async () => {
    const app = await openApp({ discogsToken: DISCOGS_TOKEN });
    const empty = await app.handle(
      new Request("http://localhost/api/v1/discover/discogs", {
        headers: { cookie: app.cookie },
      }),
    );
    expect(empty.status).toBe(422);

    const badYear = await app.handle(
      new Request("http://localhost/api/v1/discover/discogs?year=97", {
        headers: { cookie: app.cookie },
      }),
    );
    expect(badYear.status).toBe(422);

    const anon = await app.handle(
      new Request("http://localhost/api/v1/discover/discogs?genre=Jazz"),
    );
    expect(anon.status).toBe(401);
  });
});
