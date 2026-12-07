import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../plugin.ts";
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

describe("streamrip plugin actions", () => {
  it("validates download input without touching the network", async () => {
    const { context } = makeContext();
    const result = await plugin.actions.download({ url: "not a url" }, context);
    expect(result).toMatchObject({ status: "failed" });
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
    const stored = (await read()) as { config: { qobuz: { appId: string; secrets: string[] } } };
    expect(stored.config.qobuz.appId).toBe("app");
    expect(stored.config.qobuz.secrets).toEqual(["s"]);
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
