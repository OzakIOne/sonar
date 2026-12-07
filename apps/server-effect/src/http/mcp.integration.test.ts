import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";
import { createSonarSession } from "../../../mcp/src/api.ts";
import { createSonarMcpServer } from "../../../mcp/src/server.ts";

const WRITE_TOOLS = [
  "set_track_tags",
  "create_tag",
  "create_playlist",
  "add_playlist_item",
  "remove_playlist_item",
  "request_acquisition",
] as const;

const TRACK_ID = "00000000-0000-7000-8000-000000000100";
const ALBUM_ID = "00000000-0000-7000-8000-000000000010";
const ARTIST_ID = "00000000-0000-7000-8000-000000000001";

const seed = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at) VALUES
      (${ARTIST_ID}, 'QB9', 'QB9', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO albums (id, title, sort_title, added_at, updated_at) VALUES
      (${ALBUM_ID}, 'Nuit Blanche', 'Nuit Blanche', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO tracks (id, title, album_id, track_no, duration_ms, path, format, added_at, updated_at)
      VALUES (${TRACK_ID}, 'Nuit Blanche', ${ALBUM_ID}, 1, 2000, '/tmp/mcp.flac', 'flac',
        '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`;
    yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role) VALUES
      (${TRACK_ID}, ${ARTIST_ID}, 0, 'primary')`;
  });

interface Harness {
  readonly call: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
  readonly raw: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  readonly tools: () => Promise<ReadonlyArray<string>>;
  readonly close: () => Promise<void>;
  readonly dispose: () => Promise<void>;
}

const textOf = (result: unknown): Record<string, unknown> => {
  if (typeof result !== "object" || result === null) throw new Error("bad tool result");
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) throw new Error("missing content");
  const first = content[0];
  if (typeof first !== "object" || first === null) throw new Error("missing text");
  const text = (first as { text?: unknown }).text;
  if (typeof text !== "string") throw new Error("missing text");
  return JSON.parse(text) as Record<string, unknown>;
};

const createHarness = async (filename: string, readOnly = false): Promise<Harness> => {
  const web = createWebHandler({ filename, secret: "test-secret" });
  const setup = await web.handler(
    new Request("http://sonar/api/v1/auth/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "owner", password: "correct horse" }),
    }),
  );
  if (setup.status !== 201 && setup.status !== 409) {
    throw new Error(`setup failed: ${setup.status}`);
  }

  const handlerFetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    return web.handler(new Request(url, init));
  };

  const client = await createSonarSession({
    baseUrl: "http://sonar",
    username: "owner",
    password: "correct horse",
    fetch: handlerFetch,
  });

  const server = createSonarMcpServer({ client, readOnly });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const mcpClient = new Client({ name: "sonar-test", version: "1.0.0" }, { capabilities: {} });
  await mcpClient.connect(clientTransport);

  return {
    call: async (name, args) => {
      const result = await mcpClient.callTool({ name, arguments: args });
      return textOf(result);
    },
    raw: async (name, args) => mcpClient.callTool({ name, arguments: args }),
    tools: async () => {
      const listed = await mcpClient.listTools();
      return listed.tools.map((tool) => tool.name);
    },
    close: async () => {
      await mcpClient.close();
      await server.close();
    },
    dispose: web.dispose,
  };
};

describe("sonar MCP", () => {
  let filename = "";
  let harness: Harness;

  beforeEach(async () => {
    filename = join(tmpdir(), `sonar-mcp-${randomUUID()}.db`);
    await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
    await Effect.runPromise(Effect.provide(seed(), databaseLayer({ filename })));
    harness = await createHarness(filename);
  });

  afterEach(async () => {
    await harness.close();
    await harness.dispose();
    await rm(filename, { force: true });
    await rm(`${filename}-wal`, { force: true });
    await rm(`${filename}-shm`, { force: true });
  });

  test("searches, tags and builds playlists through MCP tools", async () => {
    const search = await harness.call("search_library", { q: "nuit" });
    const tracks = (search["tracks"] as Record<string, unknown>)["items"] as ReadonlyArray<
      Record<string, unknown>
    >;
    expect(tracks[0]?.["title"]).toBe("Nuit Blanche");

    const tag = await harness.call("create_tag", {
      facet: "custom",
      slug: "mcp-test",
      name: "MCP",
    });
    const tagId = String(tag["id"]);

    const applied = await harness.call("set_track_tags", { trackId: TRACK_ID, tagIds: [tagId] });
    expect(Array.isArray(applied["items"])).toBe(true);

    const effective = await harness.call("get_track_tags", { trackId: TRACK_ID });
    const slugs = (effective["items"] as ReadonlyArray<Record<string, unknown>>).map(
      (item) => (item["tag"] as Record<string, unknown>)["slug"],
    );
    expect(slugs).toContain("mcp-test");

    const playlist = await harness.call("create_playlist", {
      name: "MCP playlist",
      trackIds: [TRACK_ID],
    });
    const playlistId = String(playlist["id"]);
    const resolved = await harness.call("resolve_playlist", { playlistId });
    expect(resolved["itemCount"]).toBe(1);

    const query = await harness.call("run_query", { query: "sort:title" });
    expect(Number(query["total"])).toBe(1);
  });

  test("read-only mode hides the write tools from tools/list", async () => {
    const writable = await harness.tools();
    expect(writable).toContain("create_tag");
    expect(writable).toContain("request_acquisition");

    const readonly = await createHarness(filename, true);
    try {
      const listed = await readonly.tools();
      for (const write of WRITE_TOOLS) expect(listed).not.toContain(write);
      expect(listed).toContain("search_library");
      expect(listed).toContain("list_tags");

      const refused = await readonly
        .raw("create_tag", {
          facet: "custom",
          slug: "blocked",
          name: "Blocked",
        })
        .then(
          (value) => (value as { isError?: boolean }).isError === true,
          () => true,
        );
      expect(refused).toBe(true);

      const tags = await readonly.call("list_tags", {});
      expect(JSON.stringify(tags)).not.toContain("blocked");
    } finally {
      await readonly.close();
    }
  });
});
