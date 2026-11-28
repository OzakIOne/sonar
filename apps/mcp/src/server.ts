import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SonarClient } from "@sonar/api-client";

export interface SonarMcpOptions {
  readonly client: SonarClient;
  readonly readOnly?: boolean;
}

const facets = [
  "genre",
  "mood",
  "contexte",
  "energie",
  "langue",
  "epoque",
  "version",
  "bpm",
  "custom",
] as const;

const playModes = ["manual", "auto", "hybrid"] as const;
const origins = ["manual", "pin", "exclusion"] as const;

const messageOf = (error: unknown): string => {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    const record = Object.fromEntries(Object.entries(error));
    const code = record["code"];
    const detail = record["detail"];
    if (typeof code === "string") return typeof detail === "string" ? `${code}: ${detail}` : code;
  }
  return String(error);
};

export const createSonarMcpServer = (options: SonarMcpOptions) => {
  const server = new McpServer({ name: "sonar", version: "1.0.0" });
  const { client } = options;
  const readOnly = options.readOnly === true;

  const text = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });

  const run = async (fn: () => Promise<unknown>) => {
    try {
      return text(await fn());
    } catch (error) {
      return {
        content: [{ type: "text" as const, text: messageOf(error) }],
        isError: true,
      };
    }
  };

  const readOnlyError = () =>
    run(() => Promise.reject(new Error("server is read-only (SONAR_MCP_READ_ONLY=1)")));

  server.registerTool(
    "server_status",
    {
      title: "sonar status",
      description: "Library statistics, health and contract version of the sonar server.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      return run(async () => {
        const [health, stats, version] = await Promise.all([
          client.system.health().catch((error: unknown) => ({ error: messageOf(error) })),
          client.library.stats(),
          client.system.version(),
        ]);
        return { health, stats, version };
      });
    },
  );

  server.registerTool(
    "search_library",
    {
      title: "Search the library",
      description:
        "Search tracks, albums, artists and tags by text (accent-insensitive). Use this before anything else to find ids.",
      inputSchema: {
        q: z.string().min(1).describe("Search text"),
        types: z
          .array(z.enum(["track", "album", "artist", "tag"]))
          .optional()
          .describe("Restrict result types"),
        limit: z.number().int().min(1).max(100).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ q, types, limit }) =>
      run(async () =>
        client.library.search({ q, limit: limit ?? 20, ...(types === undefined ? {} : { types }) }),
      ),
  );

  server.registerTool(
    "list_tracks",
    {
      title: "List tracks",
      description:
        "List tracks with composable filters (text, album, artist, tag) and a sort field.",
      inputSchema: {
        q: z.string().optional(),
        albumId: z.string().optional(),
        artistId: z.string().optional(),
        tagId: z.string().optional(),
        sort: z
          .enum([
            "title",
            "-title",
            "artist",
            "-artist",
            "album",
            "-album",
            "addedAt",
            "-addedAt",
            "releaseDate",
            "-releaseDate",
            "durationMs",
            "-durationMs",
            "playCount",
            "-playCount",
          ])
          .optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      run(async () =>
        client.library.tracks({
          q: args.q,
          albumId: args.albumId,
          artistId: args.artistId,
          tagId: args.tagId,
          sort: args.sort,
          limit: args.limit ?? 50,
          offset: args.offset ?? 0,
        }),
      ),
  );

  server.registerTool(
    "get_track",
    {
      title: "Read a track",
      description: "Read one track, including its effective tags.",
      inputSchema: { trackId: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ trackId }) => run(async () => client.library.track(trackId)),
  );

  server.registerTool(
    "list_albums",
    {
      title: "List albums",
      description: "List albums with their artists and counts.",
      inputSchema: {
        q: z.string().optional(),
        artistId: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      run(async () =>
        client.library.albums({
          q: args.q,
          artistId: args.artistId,
          limit: args.limit ?? 50,
          offset: args.offset ?? 0,
        }),
      ),
  );

  server.registerTool(
    "get_album",
    {
      title: "Read an album",
      description: "Read one album with its ordered tracks.",
      inputSchema: { albumId: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ albumId }) => run(async () => client.library.album(albumId)),
  );

  server.registerTool(
    "list_artists",
    {
      title: "List artists",
      description: "List artists with album and track counts.",
      inputSchema: {
        q: z.string().optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      run(async () =>
        client.library.artists({
          q: args.q,
          limit: args.limit ?? 50,
          offset: args.offset ?? 0,
        }),
      ),
  );

  server.registerTool(
    "get_artist",
    {
      title: "Read an artist",
      description: "Read one artist.",
      inputSchema: { artistId: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ artistId }) => run(async () => client.library.artist(artistId)),
  );

  server.registerTool(
    "list_tags",
    {
      title: "List tags",
      description:
        "List tags of the facet engine (genre, mood, contexte, energie, langue, epoque, version, bpm, custom).",
      inputSchema: {
        facet: z.enum(facets).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      run(async () =>
        client.tags.list({
          facet: args.facet,
          limit: args.limit ?? 100,
          offset: args.offset ?? 0,
          sort: "facet",
        }),
      ),
  );

  server.registerTool(
    "get_track_tags",
    {
      title: "Read a track's tags",
      description:
        "Effective tags of a track with provenance (manual/auto/import) and inheritance source.",
      inputSchema: {
        trackId: z.string().uuid(),
        includeInherited: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ trackId, includeInherited }) =>
      run(async () => client.tags.forTrack(trackId, includeInherited ?? true)),
  );

  server.registerTool(
    "set_track_tags",
    {
      title: "Replace a track's manual tags",
      description:
        "Replace every manual tag assertion on a track with the given tag ids. auto/import assertions are preserved. Destructive: omitted tags are removed.",
      inputSchema: {
        trackId: z.string().uuid(),
        tagIds: z.array(z.string().uuid()),
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ trackId, tagIds }) => {
      if (readOnly) return readOnlyError();
      return run(async () =>
        client.tags.replaceForTrack(
          trackId,
          tagIds.map((tagId) => ({ tagId, value: null })),
        ),
      );
    },
  );

  server.registerTool(
    "create_tag",
    {
      title: "Create a tag",
      description: "Create a tag in one facet. Slug must be unique within the facet.",
      inputSchema: {
        facet: z.enum(facets),
        slug: z.string().min(1),
        name: z.string().min(1),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ facet, slug, name }) => {
      if (readOnly) return readOnlyError();
      return run(async () => client.tags.create({ facet, slug, name }));
    },
  );

  server.registerTool(
    "list_playlists",
    {
      title: "List playlists",
      description: "List playlists with mode, rule and item counts.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      run(async () => client.playlists.list({ limit: args.limit ?? 50, offset: args.offset ?? 0 })),
  );

  server.registerTool(
    "get_playlist",
    {
      title: "Read a playlist",
      description: "Read a playlist and its stored items (manual, pins, exclusions).",
      inputSchema: { playlistId: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ playlistId }) =>
      run(async () => {
        const playlist = await client.playlists.get(playlistId);
        const items = await client.playlists.items(playlistId, { limit: 200 });
        return { playlist, items };
      }),
  );

  server.registerTool(
    "create_playlist",
    {
      title: "Create a playlist",
      description:
        "Create a manual, automatic (rule DSL) or hybrid playlist. Track ids become manual items in order.",
      inputSchema: {
        name: z.string().min(1),
        mode: z.enum(playModes).optional(),
        rule: z.string().optional().describe("DSL rule, required for auto and hybrid"),
        trackIds: z.array(z.string().uuid()).optional(),
        description: z.string().optional(),
      },
      annotations: { readOnlyHint: false },
    },
    async (args) => {
      if (readOnly) return readOnlyError();
      return run(async () =>
        client.playlists.create({
          name: args.name,
          mode: args.mode ?? "manual",
          rule: args.rule ?? null,
          description: args.description ?? null,
          items: (args.trackIds ?? []).map((trackId) => ({ trackId })),
        }),
      );
    },
  );

  server.registerTool(
    "resolve_playlist",
    {
      title: "Preview a playlist resolution",
      description: "Resolve an auto/hybrid playlist rule without saving anything.",
      inputSchema: { playlistId: z.string().uuid() },
      annotations: { readOnlyHint: true },
    },
    async ({ playlistId }) => run(async () => client.playlists.resolve(playlistId)),
  );

  server.registerTool(
    "add_playlist_item",
    {
      title: "Add a playlist item",
      description:
        "Add a track to a playlist. origin=pin or exclusion is accepted in auto/hybrid playlists only.",
      inputSchema: {
        playlistId: z.string().uuid(),
        trackId: z.string().uuid(),
        origin: z.enum(origins).optional(),
      },
      annotations: { readOnlyHint: false },
    },
    async ({ playlistId, trackId, origin }) => {
      if (readOnly) return readOnlyError();
      return run(async () =>
        client.playlists.addItem(playlistId, { trackId, origin: origin ?? "manual" }),
      );
    },
  );

  server.registerTool(
    "remove_playlist_item",
    {
      title: "Remove a playlist item",
      description: "Remove a track from a playlist (all origins for that track).",
      inputSchema: { playlistId: z.string().uuid(), trackId: z.string().uuid() },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    async ({ playlistId, trackId }) => {
      if (readOnly) return readOnlyError();
      return run(async () => client.playlists.removeItem(playlistId, trackId));
    },
  );

  server.registerTool(
    "run_query",
    {
      title: "Run a DSL query",
      description:
        "Execute the sonar query DSL: AND by default, OR, -, parentheses, field:value, comparators, ranges, relative dates, sort:, limit:. Examples: 'genre:rap-fr energie>=4', 'special:untagged', 'sort:-playCount'.",
      inputSchema: {
        query: z.string().min(1),
        limit: z.number().int().min(1).max(500).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ query, limit, offset }) =>
      run(async () => client.views.run({ query, limit: limit ?? 100, offset: offset ?? 0 })),
  );

  server.registerTool(
    "recent_plays",
    {
      title: "Recent plays",
      description: "List the current user's plays with their scrobble state.",
      inputSchema: {
        limit: z.number().int().min(1).max(200).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      run(async () => client.scrobbles.list({ limit: args.limit ?? 50, offset: args.offset ?? 0 })),
  );

  server.registerTool(
    "discover_music",
    {
      title: "Search remote providers",
      description:
        "Search configured acquisition providers. Nothing is downloaded; use request_acquisition explicitly.",
      inputSchema: {
        q: z.string().min(1),
        providers: z.array(z.enum(["qobuz", "deezer", "youtube", "local"])).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ q, providers, limit }) =>
      run(async () =>
        client.discovery.search({
          q,
          limit: limit ?? 10,
          ...(providers === undefined ? {} : { providers }),
        }),
      ),
  );

  server.registerTool(
    "request_acquisition",
    {
      title: "Request an acquisition",
      description:
        "Explicitly request one remote item. May return a duplicate with an existing trackId, or an accepted request with jobId.",
      inputSchema: {
        provider: z.enum(["qobuz", "deezer", "youtube", "local"]),
        providerId: z.string().min(1),
        query: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ provider, providerId, query }) => {
      if (readOnly) return readOnlyError();
      return run(async () =>
        client.acquisition.create({
          provider,
          providerId,
          ...(query === undefined ? {} : { query }),
        }),
      );
    },
  );

  server.registerTool(
    "stream_url",
    {
      title: "Build a stream URL",
      description:
        "Return a playable stream URL for a track. The URL needs a browser session cookie, so it is meant for the sonar web client or a user-assisted playback.",
      inputSchema: {
        trackId: z.string().uuid(),
        format: z.enum(["original", "aac", "opus"]).optional(),
        maxBitrate: z.number().int().min(64).max(320).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ trackId, format, maxBitrate }) =>
      run(async () => ({
        url: client.urls.stream(trackId, {
          ...(format === undefined || format === "original" ? {} : { format }),
          ...(maxBitrate === undefined ? {} : { maxBitrate }),
        }),
      })),
  );

  return server;
};
