import { readFile } from "node:fs/promises";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import { nowIso } from "../ids.ts";
import * as imports from "../repositories/imports.ts";
import { createPlaylist } from "../repositories/playlists.ts";
import { createTag } from "../repositories/tags.ts";

interface ExportTrack {
  readonly title: string;
  readonly artist: string;
  readonly album?: string | null;
  readonly isrc?: string | null;
}

interface ExportPlaylist {
  readonly name: string;
  readonly tracks: ReadonlyArray<ExportTrack>;
}

const asString = (value: unknown): string | null => (typeof value === "string" ? value : null);

const parseDocument = (text: string) =>
  Effect.gen(function* () {
    const parsed = yield* Effect.try({
      try: () => JSON.parse(text) as unknown,
      catch: () => httpError(422, "invalid_import_format", "Export is not valid JSON"),
    });
    if (typeof parsed !== "object" || parsed === null || !("playlists" in parsed)) {
      return yield* Effect.fail(
        httpError(422, "invalid_import_format", "Export must contain a playlists array"),
      );
    }
    const rawPlaylists = (parsed as { playlists?: unknown }).playlists;
    if (!Array.isArray(rawPlaylists)) {
      return yield* Effect.fail(
        httpError(422, "invalid_import_format", "Export must contain a playlists array"),
      );
    }
    const playlists: ExportPlaylist[] = [];
    for (const entry of rawPlaylists) {
      if (typeof entry !== "object" || entry === null) continue;
      const record = entry as Record<string, unknown>;
      const name = asString(record["name"]);
      const tracks = record["tracks"];
      if (name === null || !Array.isArray(tracks)) continue;
      const parsedTracks: ExportTrack[] = [];
      for (const track of tracks) {
        if (typeof track !== "object" || track === null) continue;
        const item = track as Record<string, unknown>;
        const title = asString(item["title"]);
        const artist = asString(item["artist"]);
        if (title === null || artist === null) continue;
        parsedTracks.push({
          title,
          artist,
          album: asString(item["album"]),
          isrc: asString(item["isrc"]),
        });
      }
      playlists.push({ name, tracks: parsedTracks });
    }
    return playlists;
  });

const findResolved = (track: ExportTrack) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if (track.isrc !== null && track.isrc !== undefined) {
      const byIsrc = yield* sql<{ id: string }>`
        SELECT id FROM tracks WHERE isrc = ${track.isrc} LIMIT 2`;
      if (byIsrc.length === 1) return { kind: "found" as const, id: byIsrc[0]?.id ?? "" };
      if (byIsrc.length > 1) return { kind: "ambiguous" as const };
    }
    const byTitleArtist = yield* sql<{ id: string }>`
      SELECT t.id FROM tracks t
      WHERE t.title = ${track.title} COLLATE NOCASE
        AND EXISTS (
          SELECT 1 FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
          WHERE ta.track_id = t.id AND a.name = ${track.artist} COLLATE NOCASE
        )
      LIMIT 2`;
    if (byTitleArtist.length === 1) {
      return { kind: "found" as const, id: byTitleArtist[0]?.id ?? "" };
    }
    if (byTitleArtist.length > 1) return { kind: "ambiguous" as const };
    return { kind: "missing" as const };
  });

const slugify = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "playlist";

const findOrCreateCustomTag = (input: { readonly slug: string; readonly name: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT t.id FROM tags t JOIN facets f ON f.id = t.facet_id
      WHERE f.key = 'custom' AND t.slug = ${input.slug}`;
    if (rows[0] !== undefined) return rows[0].id;
    const created = yield* createTag({
      facet: "custom",
      slug: input.slug,
      name: input.name,
      color: null,
      hidden: false,
      parents: [],
      aliases: [],
    });
    return created.id;
  });

const assertImportTag = (trackId: string, tagId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT OR IGNORE INTO track_tags (track_id, tag_id, source, confidence, created_at, updated_at)
      VALUES (${trackId}, ${tagId}, 'import', 1, ${nowIso()}, ${nowIso()})`;
  });

export const runYtmusicImport = (input: {
  readonly importId: string;
  readonly path: string;
  readonly userId: string;
}) =>
  Effect.gen(function* () {
    const run = Effect.gen(function* () {
      yield* imports.updateImport(input.importId, { status: "running" });
      const text = yield* Effect.tryPromise({
        try: () => readFile(input.path, "utf8"),
        catch: () => httpError(422, "import_source_missing", "Import file is not readable"),
      });
      const playlists = yield* parseDocument(text);
      const legacyTag = yield* findOrCreateCustomTag({
        slug: "legacy-ytmusic",
        name: "Legacy YouTube Music",
      });

      let trackCount = 0;
      let resolvedCount = 0;
      let skipped = 0;
      let createdPlaylists = 0;
      const unresolved: imports.UnresolvedTrack[] = [];

      // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- import order defines playlist positions
      for (const playlist of playlists) {
        const resolvedIds: string[] = [];
        // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- unresolved list preserves source order
        for (const track of playlist.tracks) {
          trackCount += 1;
          const resolution = yield* findResolved(track);
          if (resolution.kind !== "found") {
            skipped += 1;
            unresolved.push({
              title: track.title,
              artist: track.artist,
              album: track.album ?? null,
              reason: resolution.kind === "ambiguous" ? "ambiguous_match" : "not_found",
            });
            continue;
          }
          resolvedCount += 1;
          if (!resolvedIds.includes(resolution.id)) resolvedIds.push(resolution.id);
          yield* assertImportTag(resolution.id, legacyTag);
        }

        const playlistTag = yield* findOrCreateCustomTag({
          slug: `legacy-playlist-${slugify(playlist.name)}`,
          name: `Legacy playlist: ${playlist.name}`,
        });
        for (const trackId of resolvedIds) {
          yield* assertImportTag(trackId, playlistTag);
        }

        yield* createPlaylist({
          ownerId: input.userId,
          name: playlist.name,
          description: "Import YouTube Music",
          mode: "manual",
          rule: null,
          coverId: null,
          sortHint: "manual",
          items: resolvedIds.map((trackId) => ({
            trackId,
            position: null,
            origin: "manual" as const,
          })),
        });
        createdPlaylists += 1;
      }

      yield* imports.updateImport(input.importId, {
        status: "succeeded",
        stats: {
          playlists: createdPlaylists,
          tracks: trackCount,
          resolved: resolvedCount,
          skipped,
        },
        unresolved,
      });
    });

    const result = yield* Effect.result(run);
    if (result._tag === "Failure") {
      yield* imports.updateImport(input.importId, { status: "failed" });
      return yield* Effect.fail(httpError(422, "import_failed", "YouTube Music import failed"));
    }
    return result.success;
  });
