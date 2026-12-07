import { describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin, { parseFileEntries, searchResultWithSource } from "../plugin.ts";
import { searchResultsFromPages } from "./metadata.ts";
import type { PluginContext, PluginStorage } from "../../../packages/contract/src/plugin.ts";

const makeContext = (initial: unknown = null) => {
  let stored: unknown = initial;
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
  };
  return { context, read: async () => stored };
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

  it("reports the database contents and clears it", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-plugin-"));
    try {
      const { context } = makeContext();
      await plugin.actions.config(
        { patch: { database: { path: join(directory, "downloads.db") } } },
        context,
      );
      const listed = await plugin.actions.database({ op: "list" }, context);
      expect(listed).toEqual({ downloads: [], failed: [] });
      const cleared = await plugin.actions.database({ op: "clear-downloads" }, context);
      expect(cleared).toBeUndefined();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe("rip file json input", () => {
  it("accepts the json written by search --output-file", () => {
    const items = searchResultWithSource(
      "qobuz",
      searchResultsFromPages("qobuz", "album", [
        { albums: { items: [{ id: "9", title: "Rumours" }] } },
      ]),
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
  it("redacts every secret in the config it returns", async () => {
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

    const shown = await plugin.actions.config(undefined, context);
    expect(JSON.stringify(shown)).not.toContain(secret);
    expect(shown).toMatchObject({
      config: {
        qobuz: { appId: "app", secretsCount: 1 },
        tidal: { userId: "42", countryCode: "FR" },
        deezer: { arlSet: true },
        soundcloud: { clientIdSet: true, appVersion: "1.2.3" },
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
      expect(removed).toBeUndefined();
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
