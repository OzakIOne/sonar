import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Schema } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import { loadPlugins } from "./loader.ts";

const STREAMRIP_DIRECTORY = fileURLToPath(
  new URL("../../../../plugins/streamrip", import.meta.url),
);

const ManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    actions: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
);

const readManifest = async () =>
  Schema.decodeUnknownSync(ManifestSchema)(
    await readFile(join(STREAMRIP_DIRECTORY, "plugin.json"), "utf8"),
  );

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const owner = {
  id: "00000000-0000-7000-8000-000000000001",
  username: "owner",
  role: "owner" as const,
};

const requestLibraryScan = () => Promise.resolve();
const inboxDir = "/srv/sonar/inbox";

const loadStreamrip = async () => {
  const root = await mkdtemp(join(tmpdir(), `sonar-streamrip-${randomUUID()}-`));
  roots.push(root);
  const directory = join(root, "sources");
  await mkdir(directory, { recursive: true });
  await symlink(STREAMRIP_DIRECTORY, join(directory, "streamrip"), "dir");
  const host = await loadPlugins({
    directory,
    dataDir: join(root, "data"),
    logger: () => undefined,
  });
  return { host, root };
};

describe("streamrip plugin as loaded by sonar", () => {
  test("discovers the shipped plugin and keeps every action declared in the manifest", async () => {
    const { host } = await loadStreamrip();
    const manifest = await readManifest();

    expect(host.list()).toHaveLength(1);
    const plugin = host.list()[0];
    expect(plugin).toMatchObject({ id: "streamrip", version: manifest.version });

    const declared = host
      .list()
      .flatMap((entry) => entry.actions)
      .map((action) => action.name)
      .sort();
    const expected = manifest.actions.map((action) => action.name).sort();
    expect(declared).toEqual(expected);
  });

  test("runs the config action through the host", async () => {
    const { host } = await loadStreamrip();
    const result = await Effect.runPromise(
      host.run({
        pluginId: "streamrip",
        action: "config",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: null,
      }),
    );
    expect(result).toMatchObject({
      config: { downloadsFolder: expect.any(String), defaultQuality: expect.any(Number) },
    });
  });

  test("accepts the full configuration patch shape used by the web panel", async () => {
    const { host } = await loadStreamrip();
    const patch = {
      downloadsFolder: "/music/new",
      defaultQuality: 4,
      conversion: { enabled: true, codec: "flac", samplingRate: 48000, bitDepth: 24 },
      artwork: {
        embed: false,
        embedSize: "large",
        embedMaxWidth: -1,
        saveArtwork: true,
        savedMaxWidth: -1,
      },
      filters: {
        extras: true,
        repeats: false,
        nonAlbums: false,
        features: false,
        nonStudioAlbums: false,
        nonRemaster: false,
      },
      lastfm: { source: "", fallbackSource: "" },
      concurrency: true,
      maxConnections: 6,
      requestsPerMinute: 60,
      lowerQualityIfNotAvailable: true,
    };
    const result = await Effect.runPromise(
      host.run({
        pluginId: "streamrip",
        action: "config",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: { patch },
      }),
    );
    expect(result).toMatchObject({ config: patch });
  });

  test("runs the database action against the configured path", async () => {
    const { host, root } = await loadStreamrip();
    const databasePath = join(root, "state", "downloads.db");
    await Effect.runPromise(
      host.run({
        pluginId: "streamrip",
        action: "config",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: { patch: { database: { path: databasePath } } },
      }),
    );
    const listed = await Effect.runPromise(
      host.run({
        pluginId: "streamrip",
        action: "database",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: { op: "list" },
      }),
    );
    expect(listed).toEqual({ downloads: [], failed: [], quarantined: [] });
  });

  test("reports invalid input as a result instead of throwing", async () => {
    const { host } = await loadStreamrip();
    const result = await Effect.runPromise(
      host.run({
        pluginId: "streamrip",
        action: "download",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: { url: "not a url" },
      }),
    );
    expect(result).toMatchObject({ status: "failed" });
  });

  test("refuses non-owner users and unknown actions", async () => {
    const { host } = await loadStreamrip();
    const forbidden = await Effect.runPromise(
      Effect.result(
        host.run({
          pluginId: "streamrip",
          action: "config",
          user: { ...owner, role: "member" },
          requestLibraryScan,
          inboxDir,
          input: null,
        }),
      ),
    );
    expect(forbidden._tag).toBe("Failure");

    const unknown = await Effect.runPromise(
      Effect.result(
        host.run({
          pluginId: "streamrip",
          action: "nope",
          user: owner,
          requestLibraryScan,
          inboxDir,
          input: null,
        }),
      ),
    );
    expect(unknown._tag).toBe("Failure");
  });
});
