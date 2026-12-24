import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin, { parseFileEntries, searchResultWithSource } from "../plugin.ts";
import { searchResultsFromPages } from "./metadata.ts";
import { StreamripConfig } from "./types.ts";
import type {
  PluginContext,
  PluginJson,
  PluginStorage,
} from "../../../packages/contract/src/plugin.ts";

const previousDataDir = process.env["SONAR_DATA_DIR"];
let dataDir = "";

beforeAll(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "streamrip-data-"));
  await mkdir(join(dataDir, "plugins", "streamrip", "downloads"), { recursive: true });
  process.env["SONAR_DATA_DIR"] = dataDir;
});

afterAll(async () => {
  if (previousDataDir === undefined) delete process.env["SONAR_DATA_DIR"];
  else process.env["SONAR_DATA_DIR"] = previousDataDir;
  await rm(dataDir, { recursive: true, force: true });
});

const ManifestQueues = Schema.fromJsonString(
  Schema.Struct({
    actions: Schema.Array(
      Schema.Struct({ name: Schema.String, queue: Schema.optionalKey(Schema.String) }),
    ),
  }),
);

type Row = {
  readonly source: string;
  readonly mediaType: string;
  readonly id: string;
};

const withSql = <A, E>(
  dbPath: string,
  body: (sql: SqlClient.SqlClient) => Effect.Effect<A, E>,
): Promise<A> =>
  Effect.runPromise(
    Effect.flatMap(SqlClient.SqlClient, body).pipe(
      Effect.provide(SqliteClient.layer({ filename: dbPath })),
    ),
  );

const seedRow = (
  dbPath: string,
  table: "downloads" | "failed_downloads",
  row: Row,
): Promise<unknown> =>
  withSql(
    dbPath,
    (sql) =>
      sql`INSERT INTO ${sql(table)} (source, media_type, id) VALUES (${row.source}, ${row.mediaType}, ${row.id})`,
  );

const seedLegacyDb = (dbPath: string): Promise<void> =>
  withSql(dbPath, (sql) =>
    Effect.gen(function* () {
      yield* sql`CREATE TABLE downloads (id TEXT PRIMARY KEY)`;
      yield* sql`INSERT INTO downloads (id) VALUES ('abc')`;
    }),
  );

const makeContext = (initial: PluginJson = null) => {
  let stored: PluginJson = initial;
  const storage: PluginStorage = {
    read: async () => stored,
    write: async (value) => {
      stored = value;
    },
  };
  const context: PluginContext = {
    storage,
    log: () => undefined,
    userId: "test",
    username: "test",
    role: "owner",
    requestLibraryScan: () => Promise.resolve(),
    inboxDir: "/srv/sonar/inbox",
  };
  return { context, read: async () => stored };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const storedConfig = (stored: unknown): StreamripConfig => {
  if (!isRecord(stored) || stored["config"] === undefined) {
    throw new Error("the plugin stored no config");
  }
  return Schema.decodeUnknownSync(StreamripConfig)(stored["config"]);
};

const sectionOf = <A>(value: A | undefined): A => {
  if (value === undefined) throw new Error("the plugin stored no credentials for that source");
  return value;
};

const withDownloads = async <A>(
  options: { readonly failedTable: boolean },
  body: (input: { readonly folder: string; readonly context: PluginContext }) => Promise<A>,
): Promise<A> => {
  const folder = await mkdtemp(join(tmpdir(), "streamrip-downloads-"));
  try {
    const { context } = makeContext({
      config: {
        downloadsFolder: folder,
        database: options.failedTable
          ? { path: join(folder, "downloads.db") }
          : { downloadsEnabled: false, failedDownloadsEnabled: false },
      },
    });
    return await body({ folder, context });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

describe("streamrip plugin actions", () => {
  it("validates download input without touching the network", async () => {
    const { context } = makeContext();
    const result = await plugin.actions.download({ url: "not a url" }, context);
    expect(result).toMatchObject({ status: "failed" });
  });

  it("clears leftover partial files when a download starts, not when another action runs", async () => {
    await withDownloads({ failedTable: true }, async ({ folder, context }) => {
      await writeFile(join(folder, "01. Running - Track.part.flac"), "partial");
      await writeFile(join(folder, "cover.jpg"), "image");

      await plugin.actions.failed({}, context);
      expect(await readdir(folder)).toContain("01. Running - Track.part.flac");

      await plugin.actions.download({ url: "not a url" }, context);
      const left = await readdir(folder);
      expect(left).not.toContain("01. Running - Track.part.flac");
      expect(left).toContain("cover.jpg");
    });
  });

  it("gives the downloading actions their own queue and no other", async () => {
    const manifest = Schema.decodeUnknownSync(ManifestQueues)(
      await readFile(new URL("../plugin.json", import.meta.url), "utf8"),
    );
    const queued = manifest.actions.filter((action) => action.queue !== undefined);
    expect(new Set(queued.map((action) => action.queue)).size).toBe(1);
    expect(new Set(queued.map((action) => action.name))).toEqual(
      new Set(["download", "file", "id", "repair"]),
    );
  });

  it("refuses a login it cannot verify and stores nothing", async () => {
    const { context, read } = makeContext();
    const result = await plugin.actions.login(
      { source: "qobuz", credentials: { qobuz: { emailOrUserId: "", passwordOrToken: "" } } },
      context,
    );
    expect(result).toMatchObject({ source: "qobuz", loggedIn: false });
    expect(await read()).toBeNull();
  });

  it("rejects a login for a source it does not have", async () => {
    const { context } = makeContext();
    const result = await plugin.actions.login({ source: "spotify" }, context);
    expect(result).toMatchObject({ error: expect.stringContaining("Invalid input") });
  });

  it("reports an invalid stored config instead of silently resetting it", async () => {
    const { context } = makeContext({ config: { conversion: { codec: "ogg" } } });
    const result = await plugin.actions.sources({}, context);
    expect(result).toMatchObject({ error: expect.stringContaining("Invalid stored config") });
  });

  it("rejects unknown Spotify and Apple Music URLs", async () => {
    const { context } = makeContext();
    const spotify = await plugin.actions.download(
      { url: "https://open.spotify.com/playlist/abc" },
      context,
    );
    expect(spotify).toMatchObject({ status: "failed" });
    const apple = await plugin.actions.download(
      { url: "https://music.apple.com/us/playlist/abc" },
      context,
    );
    expect(apple).toMatchObject({ status: "failed" });
  });

  it("stores config updates through plugin storage", async () => {
    const { context, read } = makeContext();
    const result = await plugin.actions.config(
      { quality: 4, patch: { filepaths: { truncateTo: 80 } } },
      context,
    );
    expect(result).toMatchObject({ config: { defaultQuality: 4 } });
    const stored = await read();
    expect(stored).toMatchObject({ config: { defaultQuality: 4, filepaths: { truncateTo: 80 } } });
  });

  it("rejects a config quality above the ceiling without writing it", async () => {
    const { context, read } = makeContext();
    const result = await plugin.actions.config({ quality: 9 }, context);
    expect(result).toMatchObject({ error: expect.stringContaining("Invalid config") });
    expect(await read()).toBeNull();
  });

  it("stores source credentials", async () => {
    const { context, read } = makeContext();
    await plugin.actions.config(
      {
        credentials: {
          qobuz: { emailOrUserId: "a@b.c", passwordOrToken: "hash", appId: "app", secrets: ["s"] },
        },
      },
      context,
    );
    expect(await read()).toMatchObject({ config: { qobuz: { appId: "app", secrets: ["s"] } } });
  });

  it("reports the database contents, the quarantined rows and the clears", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-plugin-"));
    try {
      const { context } = makeContext();
      await plugin.actions.config(
        { patch: { database: { path: join(directory, "downloads.db") } } },
        context,
      );
      const listed = await plugin.actions.database({ op: "list" }, context);
      expect(listed).toEqual({ downloads: [], failed: [], quarantined: [] });
      const clearedDownloads = await plugin.actions.database({ op: "clear-downloads" }, context);
      expect(clearedDownloads).toEqual({ cleared: true });
      const clearedFailed = await plugin.actions.database({ op: "clear-failed" }, context);
      expect(clearedFailed).toEqual({ cleared: true });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("exposes the rows the migration had to quarantine", async () => {
    await withDownloads({ failedTable: true }, async ({ folder, context }) => {
      await seedLegacyDb(join(folder, "downloads.db"));
      const listed = await plugin.actions.database({ op: "list" }, context);
      expect(listed).toMatchObject({ downloads: [], quarantined: ["abc"] });
    });
  });
});

describe("streamrip actions never let a storage failure escape", () => {
  it("answers with the read error instead of throwing", async () => {
    const storage: PluginStorage = {
      read: async () => {
        throw new Error("EACCES: permission denied, open 'state.json'");
      },
      write: async () => undefined,
    };
    const context: PluginContext = {
      storage,
      log: () => undefined,
      userId: "test",
      username: "test",
      role: "owner",
      requestLibraryScan: () => Promise.resolve(),
      inboxDir: "/srv/sonar/inbox",
    };

    expect(await plugin.actions.sources({}, context)).toMatchObject({
      error: expect.stringContaining("EACCES"),
    });
    expect(await plugin.actions.database({ op: "list" }, context)).toMatchObject({
      error: expect.stringContaining("EACCES"),
    });
    expect(await plugin.actions.repair({}, context)).toMatchObject({
      error: expect.stringContaining("EACCES"),
    });
  });

  it("answers with the write error instead of throwing", async () => {
    const storage: PluginStorage = {
      read: async () => null,
      write: async () => {
        throw new Error("ENOSPC: no space left on device");
      },
    };
    const context: PluginContext = {
      storage,
      log: () => undefined,
      userId: "test",
      username: "test",
      role: "owner",
      requestLibraryScan: () => Promise.resolve(),
      inboxDir: "/srv/sonar/inbox",
    };

    expect(await plugin.actions.config({ quality: 2 }, context)).toMatchObject({
      error: expect.stringContaining("ENOSPC"),
    });
  });
});

describe("rip file json input", () => {
  it("accepts the json written by search --output-file", () => {
    const items = searchResultWithSource(
      "qobuz",
      searchResultsFromPages({
        source: "qobuz",
        mediaType: "album",
        pages: [{ albums: { items: [{ id: "9", title: "Rumours" }] } }],
      }),
    );
    expect(items[0]).toMatchObject({ source: "qobuz" });
    expect(parseFileEntries(JSON.stringify(items, null, 2))).toEqual([
      { source: "qobuz", mediaType: "album", id: "9" },
    ]);
  });

  it("accepts the snake_case entries written by upstream rip search", () => {
    expect(
      parseFileEntries('[{"source":"tidal","media_type":"album","id":"7","desc":"Rumours"}]'),
    ).toEqual([{ source: "tidal", mediaType: "album", id: "7" }]);
  });

  it("ignores a file that is not a json list of entries", () => {
    expect(parseFileEntries("https://tidal.com/browse/track/1\n# comment\n")).toBeNull();
    expect(parseFileEntries("[]")).toBeNull();
    expect(parseFileEntries("")).toBeNull();
    expect(parseFileEntries('[{"source":"spotify","mediaType":"track","id":"1"}]')).toBeNull();
  });

  it("downloads every entry by id instead of parsing it as a url", async () => {
    await withDownloads({ failedTable: false }, async ({ folder, context }) => {
      await writeFile(
        join(folder, "search.json"),
        JSON.stringify([
          { source: "qobuz", mediaType: "track", id: "123", title: "Dreams", desc: "Fleetwood" },
          { source: "deezer", mediaType: "track", id: "456", title: "Dreams", desc: "Fleetwood" },
        ]),
      );
      const result = await plugin.actions.file({ path: "search.json" }, context);
      expect(result).toMatchObject({
        results: [
          { source: "qobuz", mediaType: "track", id: "123", status: "failed" },
          { source: "deezer", mediaType: "track", id: "456", status: "failed" },
        ],
      });
    });
  });

  it("requests no library scan when nothing was downloaded", async () => {
    await withDownloads({ failedTable: false }, async ({ folder, context }) => {
      let scans = 0;
      await writeFile(join(folder, "urls.txt"), "not-a-url\n");
      await plugin.actions.file(
        { path: "urls.txt" },
        {
          ...context,
          inboxDir: "/srv/sonar/inbox",
          requestLibraryScan: async () => {
            scans += 1;
          },
        },
      );
      expect(scans).toBe(0);
    });
  });

  it("keeps reading a plain file of urls", async () => {
    await withDownloads({ failedTable: false }, async ({ folder, context }) => {
      await writeFile(join(folder, "urls.txt"), "not-a-url\n");
      const result = await plugin.actions.file({ path: join(folder, "urls.txt") }, context);
      expect(result).toMatchObject({
        url: "not-a-url",
        status: "failed",
        error: expect.stringContaining("Unable to parse URL"),
      });
    });
  });

  it("splits on any whitespace and downloads a repeated url once", async () => {
    await withDownloads({ failedTable: false }, async ({ folder, context }) => {
      await writeFile(join(folder, "urls.txt"), "not-a-url  not-a-url\tnot-a-url\n# comment\n");
      const result = await plugin.actions.file({ path: "urls.txt" }, context);
      expect(result).toEqual({
        url: "not-a-url",
        status: "failed",
        files: [],
        error: expect.stringContaining("Unable to parse URL"),
      });
    });
  });

  it("fails when the url file cannot be read", async () => {
    await withDownloads({ failedTable: false }, async ({ context }) => {
      const result = await plugin.actions.file({ path: "/nonexistent/urls.txt" }, context);
      expect(result).toMatchObject({
        error: expect.stringContaining("Unable to read /nonexistent/urls.txt"),
      });
    });
  });
});

describe("rip file reads stay inside the downloads folder", () => {
  it("refuses a path outside the downloads folder, through .., or through a symlink", async () => {
    const root = await mkdtemp(join(tmpdir(), "streamrip-guard-"));
    try {
      const folder = join(root, "downloads");
      const outside = join(root, "outside");
      await mkdir(join(folder, "sub"), { recursive: true });
      await mkdir(outside, { recursive: true });
      const outsideFile = join(outside, "urls.txt");
      await writeFile(outsideFile, "not-a-url\n");
      await writeFile(join(folder, "urls.txt"), "not-a-url\n");
      const { context } = makeContext({
        config: {
          downloadsFolder: folder,
          database: { downloadsEnabled: false, failedDownloadsEnabled: false },
        },
      });

      const absolute = await plugin.actions.file({ path: outsideFile }, context);
      expect(absolute).toMatchObject({
        error: expect.stringContaining("it is outside the downloads folder"),
      });

      const dotDot = await plugin.actions.file(
        { path: join("sub", "..", "..", "outside", "urls.txt") },
        context,
      );
      expect(dotDot).toMatchObject({
        error: expect.stringContaining("it is outside the downloads folder"),
      });

      const link = join(folder, "link.txt");
      await symlink(outsideFile, link);
      const throughLink = await plugin.actions.file({ path: link }, context);
      expect(throughLink).toMatchObject({
        error: expect.stringContaining("the symbolic link leaves the downloads folder"),
      });

      const relative = await plugin.actions.file({ path: "urls.txt" }, context);
      expect(relative).toMatchObject({ url: "not-a-url", status: "failed" });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("streamrip credentials never leave the plugin in clear", () => {
  it("masks every secret field and keeps the shape of its section", async () => {
    const { context } = makeContext();
    const secret = "0123456789abcdef-secret";
    await plugin.actions.config(
      {
        credentials: {
          qobuz: {
            emailOrUserId: "a@b.c",
            passwordOrToken: secret,
            appId: "app",
            secrets: [secret],
          },
          tidal: {
            userId: "42",
            countryCode: "FR",
            accessToken: secret,
            refreshToken: secret,
            tokenExpiry: "0",
          },
          deezer: { arl: secret },
          soundcloud: { clientId: secret, appVersion: "1.2.3" },
        },
      },
      context,
    );

    const shown = await plugin.actions.config(null, context);
    expect(JSON.stringify(shown)).not.toContain(secret);
    expect(shown).toMatchObject({
      config: {
        qobuz: { emailOrUserId: "a@b.c", passwordOrToken: "***", secrets: ["***"], appId: "app" },
        tidal: { userId: "42", countryCode: "FR", accessToken: "***", refreshToken: "***" },
        deezer: { arl: "***" },
        soundcloud: { clientId: "***", appVersion: "1.2.3" },
      },
    });
  });

  it("leaves an empty Deezer cookie empty so a client can tell it is missing", async () => {
    const { context } = makeContext();
    await plugin.actions.config({ credentials: { deezer: { arl: "" } } }, context);

    const shown = await plugin.actions.config(null, context);
    expect(shown).toMatchObject({ config: { deezer: { arl: "" } } });
  });

  it("keeps every non-secret field a credential section carries", async () => {
    const { context, read } = makeContext();
    const secret = "0123456789abcdef-secret";
    await plugin.actions.config(
      {
        credentials: {
          qobuz: {
            emailOrUserId: "listener@example.com",
            passwordOrToken: secret,
            appId: "app",
            secrets: [secret, secret],
          },
          tidal: {
            userId: "42",
            countryCode: "FR",
            accessToken: secret,
            refreshToken: secret,
            tokenExpiry: "1893456000",
          },
          deezer: { arl: secret, useDeezloader: true },
          soundcloud: { clientId: secret, appVersion: "1.2.3" },
        },
      },
      context,
    );

    const effective = storedConfig(await read());
    const qobuz = sectionOf(effective.qobuz);
    const tidal = sectionOf(effective.tidal);
    const deezer = sectionOf(effective.deezer);
    const soundcloud = sectionOf(effective.soundcloud);

    const shown = await plugin.actions.config(null, context);

    expect(shown).toEqual({
      config: {
        ...effective,
        qobuz: { ...qobuz, passwordOrToken: "***", secrets: qobuz.secrets.map(() => "***") },
        tidal: { ...tidal, accessToken: "***", refreshToken: "***" },
        deezer: { ...deezer, arl: "***" },
        soundcloud: { ...soundcloud, clientId: "***" },
      },
    });
  });

  it("keeps every non-secret field of the effective config", async () => {
    const { context } = makeContext();
    const secret = "0123456789abcdef-secret";
    await plugin.actions.config(
      {
        patch: { requestsPerMinute: 12, verifySsl: false, filepaths: { truncateTo: 80 } },
        credentials: {
          qobuz: {
            emailOrUserId: "a@b.c",
            passwordOrToken: secret,
            appId: "app",
            secrets: [secret],
          },
          tidal: {
            userId: "42",
            countryCode: "FR",
            accessToken: secret,
            refreshToken: secret,
            tokenExpiry: "0",
          },
          deezer: { arl: secret },
          soundcloud: { clientId: secret, appVersion: "1.2.3" },
        },
      },
      context,
    );

    const shown = await plugin.actions.config(null, context);
    expect(JSON.stringify(shown)).not.toContain(secret);
    expect(shown).toMatchObject({
      config: {
        requestsPerMinute: 12,
        verifySsl: false,
        lowerQualityIfNotAvailable: true,
        sourceSubdirectories: false,
        filepaths: { truncateTo: 80, addSinglesToFolder: false },
        metadata: { setPlaylistToAlbum: true, renumberPlaylistTracks: true },
        filters: { extras: false, nonRemaster: false },
        conversion: { enabled: false, codec: "alac" },
        artwork: { embed: true },
        database: { downloadsEnabled: true },
        lastfm: { source: "" },
      },
    });
  });
});

describe("repair converges on the failed table", () => {
  it("keeps an entry it cannot repair and counts it once", async () => {
    await withDownloads({ failedTable: true }, async ({ context }) => {
      const seeded = await plugin.actions.id(
        { source: "qobuz", mediaType: "track", id: "4242" },
        context,
      );
      expect(seeded).toMatchObject({ status: "failed" });
      expect(await plugin.actions.failed({}, context)).toMatchObject([
        { source: "qobuz", mediaType: "track", id: "4242" },
      ]);

      const first = await plugin.actions.repair({}, context);
      expect(first).toMatchObject({ repaired: 0, remaining: 1 });

      const second = await plugin.actions.repair({}, context);
      expect(second).toMatchObject({ repaired: 0, remaining: 1 });

      expect(await plugin.actions.failed({}, context)).toMatchObject([
        { source: "qobuz", mediaType: "track", id: "4242" },
      ]);
    });
  });

  it("skips a row whose id is a search query and keeps it in remaining", async () => {
    await withDownloads({ failedTable: true }, async ({ folder, context }) => {
      const dbPath = join(folder, "downloads.db");
      await plugin.actions.database({ op: "list" }, context);
      await seedRow(dbPath, "failed_downloads", {
        source: "qobuz",
        mediaType: "track",
        id: "Dreams Fleetwood Mac",
      });

      const result = await plugin.actions.repair({}, context);

      expect(result).toMatchObject({ repaired: 0, remaining: 1 });
      expect(result).toMatchObject({
        results: [
          {
            id: "Dreams Fleetwood Mac",
            status: "failed",
            error: expect.stringContaining("not a provider media id"),
          },
        ],
      });
      expect(await plugin.actions.failed({}, context)).toEqual([
        { source: "qobuz", mediaType: "track", id: "Dreams Fleetwood Mac" },
      ]);
    });
  });

  it("counts a row it really deleted as repaired", async () => {
    await withDownloads({ failedTable: true }, async ({ folder, context }) => {
      const dbPath = join(folder, "downloads.db");
      await plugin.actions.database({ op: "list" }, context);
      await seedRow(dbPath, "downloads", { source: "qobuz", mediaType: "track", id: "4242" });
      await seedRow(dbPath, "failed_downloads", {
        source: "qobuz",
        mediaType: "track",
        id: "4242",
      });

      const result = await plugin.actions.repair({}, context);

      expect(result).toMatchObject({ repaired: 1, remaining: 0 });
      expect(await plugin.actions.failed({}, context)).toEqual([]);
    });
  });
});

describe("database remove-failed drops one provider only", () => {
  it("removes the row of the requested source and keeps the other one", async () => {
    await withDownloads({ failedTable: true }, async ({ context }) => {
      await plugin.actions.id({ source: "qobuz", mediaType: "track", id: "7" }, context);
      await plugin.actions.id({ source: "deezer", mediaType: "track", id: "7" }, context);
      expect(await plugin.actions.failed({}, context)).toMatchObject([
        { source: "deezer", mediaType: "track", id: "7" },
        { source: "qobuz", mediaType: "track", id: "7" },
      ]);

      const removed = await plugin.actions.database(
        { op: "remove-failed", source: "qobuz", mediaType: "track", id: "7" },
        context,
      );
      expect(removed).toEqual({ removed: 1 });
      expect(await plugin.actions.failed({}, context)).toMatchObject([
        { source: "deezer", mediaType: "track", id: "7" },
      ]);
    });
  });

  it("refuses remove-failed without the full key", async () => {
    await withDownloads({ failedTable: true }, async ({ context }) => {
      const result = await plugin.actions.database({ op: "remove-failed", id: "7" }, context);
      expect(result).toMatchObject({
        error: expect.stringContaining("remove-failed requires source, mediaType and id"),
      });
    });
  });
});
