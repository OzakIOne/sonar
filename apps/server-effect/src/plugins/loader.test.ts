import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import { loadPlugins } from "./loader.ts";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const writePlugin = async (root: string): Promise<string> => {
  const directory = join(root, "plugins", "counter");
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "plugin.json"),
    JSON.stringify({
      id: "counter",
      name: "Counter",
      version: "1.0.0",
      description: "Counts plays",
      apiVersion: 1,
      actions: [{ name: "summary", description: "Summarise" }],
    }),
  );
  await writeFile(
    join(directory, "plugin.js"),
    `export default {
  hooks: {
    "play.recorded": async (_payload, context) => {
      const value = (await context.storage.read()) ?? { plays: 0 };
      await context.storage.write({ plays: value.plays + 1 });
    },
  },
  actions: {
    summary: async (_input, context) => (await context.storage.read()) ?? { plays: 0 },
  },
};
`,
  );
  return join(root, "plugins");
};

const user = {
  id: "00000000-0000-7000-8000-000000000001",
  username: "owner",
  role: "owner" as const,
};

describe("plugin loader", () => {
  test("loads a plugin, runs actions and fires hooks", async () => {
    const root = await mkdtemp(join(tmpdir(), `sonar-plugin-${randomUUID()}-`));
    roots.push(root);
    const directory = await writePlugin(root);
    const host = await loadPlugins({ directory, dataDir: root, logger: () => undefined });

    expect(host.list()).toHaveLength(1);
    expect(host.list()[0]).toMatchObject({ id: "counter", enabled: true });

    const before = await Effect.runPromise(
      host.run({ pluginId: "counter", action: "summary", user, input: null }),
    );
    expect(before).toEqual({ plays: 0 });

    await Effect.runPromise(host.emit("play.recorded", { trackId: "t1" }));
    const after = await Effect.runPromise(
      host.run({ pluginId: "counter", action: "summary", user, input: null }),
    );
    expect(after).toEqual({ plays: 1 });
  });

  test("reports unknown plugins and actions", async () => {
    const root = await mkdtemp(join(tmpdir(), `sonar-plugin-${randomUUID()}-`));
    roots.push(root);
    const directory = await writePlugin(root);
    const host = await loadPlugins({ directory, dataDir: root, logger: () => undefined });

    const missing = await Effect.runPromise(
      Effect.result(host.run({ pluginId: "nope", action: "summary", user, input: null })),
    );
    expect(missing._tag).toBe("Failure");

    const action = await Effect.runPromise(
      Effect.result(host.run({ pluginId: "counter", action: "nope", user, input: null })),
    );
    expect(action._tag).toBe("Failure");
  });
});
