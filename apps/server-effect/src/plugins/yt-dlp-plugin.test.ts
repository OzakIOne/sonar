import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Schema } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import { loadPlugins } from "./loader.ts";

const PLUGIN_DIRECTORY = fileURLToPath(new URL("../../../../plugins/yt-dlp", import.meta.url));

const ManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    actions: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
);

const readManifest = async () =>
  Schema.decodeUnknownSync(ManifestSchema)(
    await readFile(join(PLUGIN_DIRECTORY, "plugin.json"), "utf8"),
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

const loadYtDlp = async () => {
  const root = await mkdtemp(join(tmpdir(), "sonar-ytdlp-" + randomUUID() + "-"));
  roots.push(root);
  const directory = join(root, "sources");
  await mkdir(directory, { recursive: true });
  await symlink(PLUGIN_DIRECTORY, join(directory, "yt-dlp"), "dir");
  const host = await loadPlugins({
    directory,
    dataDir: join(root, "data"),
    logger: () => undefined,
  });
  return { host, root };
};

describe("yt-dlp plugin as loaded by sonar", () => {
  test("discovers the shipped plugin and keeps every declared action", async () => {
    const { host } = await loadYtDlp();
    const manifest = await readManifest();

    expect(host.list()).toHaveLength(1);
    expect(host.list()[0]).toMatchObject({ id: "yt-dlp", version: manifest.version });

    const declared = host
      .list()[0]
      ?.actions.map((action) => action.name)
      .sort();
    expect(declared).toEqual(manifest.actions.map((action) => action.name).sort());
  });

  test("answers the config action with the defaults before anything is stored", async () => {
    const { host } = await loadYtDlp();
    const result = await Effect.runPromise(
      host.run({
        pluginId: "yt-dlp",
        action: "config",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: {},
      }),
    );
    expect(result).toMatchObject({ config: { audioFormat: "best", concurrency: 1 } });
  });

  test("refuses a configuration patch outside the bounds", async () => {
    const { host } = await loadYtDlp();
    const result = await Effect.runPromise(
      host.run({
        pluginId: "yt-dlp",
        action: "config",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: { patch: { concurrency: 0 } },
      }),
    );
    expect(result).toMatchObject({ error: expect.stringContaining("concurrency (1 to 8)") });
  });

  test("reports the error code of a refused action", async () => {
    const { host } = await loadYtDlp();
    const result = await Effect.runPromise(
      host.run({
        pluginId: "yt-dlp",
        action: "cancel",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: { jobId: "not-a-uuid" },
      }),
    );
    expect(result).toMatchObject({ code: "not_found" });
  });

  test("accepts the full configuration patch shape used by the web panel", async () => {
    const { host } = await loadYtDlp();
    const patch = {
      audioFormat: "mp3",
      mediaMode: "both",
      videoFormat: "mkv",
      playlist: false,
      embedMetadata: false,
      embedThumbnail: true,
      concurrency: 2,
      cookieFile: null,
      proxy: null,
      retries: 5,
    };
    const saved = await Effect.runPromise(
      host.run({
        pluginId: "yt-dlp",
        action: "config",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: { patch },
      }),
    );
    expect(saved).toMatchObject({ config: patch });
  });

  test("stores a configuration patch and reads it back", async () => {
    const { host } = await loadYtDlp();
    const patched = await Effect.runPromise(
      host.run({
        pluginId: "yt-dlp",
        action: "config",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: { patch: { audioFormat: "opus", concurrency: 2 } },
      }),
    );
    expect(patched).toMatchObject({ config: { audioFormat: "opus", concurrency: 2 } });

    const reread = await Effect.runPromise(
      host.run({
        pluginId: "yt-dlp",
        action: "config",
        user: owner,
        requestLibraryScan,
        inboxDir,
        input: {},
      }),
    );
    expect(reread).toMatchObject({ config: { audioFormat: "opus", concurrency: 2 } });
  });
});
