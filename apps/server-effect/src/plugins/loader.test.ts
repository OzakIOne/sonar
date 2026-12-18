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

const requestLibraryScan = () => Promise.resolve();
const inboxDir = "/srv/sonar/inbox";

describe("plugin loader", () => {
  test("loads a plugin, runs actions and fires hooks", async () => {
    const root = await mkdtemp(join(tmpdir(), `sonar-plugin-${randomUUID()}-`));
    roots.push(root);
    const directory = await writePlugin(root);
    const host = await loadPlugins({ directory, dataDir: root, logger: () => undefined });

    expect(host.list()).toHaveLength(1);
    expect(host.list()[0]).toMatchObject({ id: "counter", enabled: true });

    const before = await Effect.runPromise(
      host.run({
        pluginId: "counter",
        action: "summary",
        user,
        requestLibraryScan,
        inboxDir,
        input: null,
      }),
    );
    expect(before).toEqual({ plays: 0 });

    await Effect.runPromise(host.emit("play.recorded", { trackId: "t1" }));
    const after = await Effect.runPromise(
      host.run({
        pluginId: "counter",
        action: "summary",
        user,
        requestLibraryScan,
        inboxDir,
        input: null,
      }),
    );
    expect(after).toEqual({ plays: 1 });
  });

  test("reports unknown plugins and actions", async () => {
    const root = await mkdtemp(join(tmpdir(), `sonar-plugin-${randomUUID()}-`));
    roots.push(root);
    const directory = await writePlugin(root);
    const host = await loadPlugins({ directory, dataDir: root, logger: () => undefined });

    const missing = await Effect.runPromise(
      Effect.result(
        host.run({
          pluginId: "nope",
          action: "summary",
          user,
          requestLibraryScan,
          inboxDir,
          input: null,
        }),
      ),
    );
    expect(missing._tag).toBe("Failure");

    const action = await Effect.runPromise(
      Effect.result(
        host.run({
          pluginId: "counter",
          action: "nope",
          user,
          requestLibraryScan,
          inboxDir,
          input: null,
        }),
      ),
    );
    expect(action._tag).toBe("Failure");
  });

  test("loads a theme and UI-only plugin without a JS module and sanitizes tokens and slots", async () => {
    const root = await mkdtemp(join(tmpdir(), `sonar-plugin-${randomUUID()}-`));
    roots.push(root);
    const pluginDir = join(root, "plugins", "neon-theme");
    await mkdir(pluginDir, { recursive: true });
    await writeFile(
      join(pluginDir, "plugin.json"),
      JSON.stringify({
        id: "neon-theme",
        name: "Neon Theme",
        version: "1.0.0",
        description: "Custom theme and UI slots",
        apiVersion: 1,
        themes: [
          {
            id: "neon-dark",
            name: "Neon Dark",
            colorScheme: "dark",
            themeColor: "#0a0714",
            tokens: {
              "--surface-0": "#0a0714",
              "--accent": "#ff4fd8",
              "not-a-var": "#fff",
              "--bad-val": "red; background: url(evil)",
            },
            cssFile: "theme.css",
          },
        ],
        ui: {
          cssFile: "ui.css",
          slots: [
            {
              slot: "sidebar.footer",
              title: "Neon Mode",
              body: "Active custom look",
              badge: "Beta",
              href: "/plugins",
            },
            {
              slot: "player.badge",
              title: "Unsafe Link",
              href: "javascript:alert(1)",
            },
          ],
        },
      }),
    );
    await writeFile(join(pluginDir, "theme.css"), ":root { --radius-md: 4px; }");
    await writeFile(join(pluginDir, "ui.css"), ".player-bar { border-top-width: 2px; }");

    const host = await loadPlugins({
      directory: join(root, "plugins"),
      dataDir: root,
      logger: () => undefined,
    });
    const list = host.list();
    expect(list).toHaveLength(1);
    const plugin = list[0];
    expect(plugin?.themes).toEqual([
      {
        id: "neon-dark",
        name: "Neon Dark",
        colorScheme: "dark",
        themeColor: "#0a0714",
        tokens: {
          "--surface-0": "#0a0714",
          "--accent": "#ff4fd8",
        },
        css: ":root { --radius-md: 4px; }",
      },
    ]);
    expect(plugin?.ui).toEqual({
      css: ".player-bar { border-top-width: 2px; }",
      slots: [
        {
          slot: "sidebar.footer",
          title: "Neon Mode",
          body: "Active custom look",
          badge: "Beta",
          href: "/plugins",
        },
        {
          slot: "player.badge",
          title: "Unsafe Link",
        },
      ],
    });
  });

  test("rejects plugin CSS path traversal and forbidden @import or </style directives", async () => {
    const root = await mkdtemp(join(tmpdir(), `sonar-plugin-${randomUUID()}-`));
    roots.push(root);
    const logs: string[] = [];

    const traversalDir = join(root, "plugins", "traversal");
    await mkdir(traversalDir, { recursive: true });
    await writeFile(
      join(traversalDir, "plugin.json"),
      JSON.stringify({
        id: "traversal",
        name: "Traversal",
        version: "1.0.0",
        apiVersion: 1,
        ui: { cssFile: "../escape.css" },
      }),
    );

    const importDir = join(root, "plugins", "bad-css");
    await mkdir(importDir, { recursive: true });
    await writeFile(
      join(importDir, "plugin.json"),
      JSON.stringify({
        id: "bad-css",
        name: "Bad CSS",
        version: "1.0.0",
        apiVersion: 1,
        ui: { cssFile: "bad.css" },
      }),
    );
    await writeFile(join(importDir, "bad.css"), '@import url("https://evil.example/x.css");');

    const host = await loadPlugins({
      directory: join(root, "plugins"),
      dataDir: root,
      logger: (msg) => logs.push(msg),
    });
    expect(host.list()).toHaveLength(0);
    expect(logs).toHaveLength(2);
  });
});
