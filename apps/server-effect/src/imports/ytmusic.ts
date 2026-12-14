import { readFile } from "node:fs/promises";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import { nowIso } from "../ids.ts";
import * as imports from "../repositories/imports.ts";
import { createPlaylist } from "../repositories/playlists.ts";
import { createTag } from "../repositories/tags.ts";

const ExportTrackSchema = Schema.Struct({
  title: Schema.String,
  artist: Schema.String,
  album: Schema.optionalKey(Schema.NullOr(Schema.String)),
  isrc: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const ExportPlaylistRawSchema = Schema.Struct({
  name: Schema.String,
  tracks: Schema.Array(Schema.Unknown),
});

const ExportDocumentRawSchema = Schema.fromJsonString(
  Schema.Struct({
    playlists: Schema.Array(Schema.Unknown),
  }),
);

type ExportTrack = typeof ExportTrackSchema.Type;

interface ExportPlaylist {
  readonly name: string;
  readonly tracks: ReadonlyArray<ExportTrack>;
}

const decodeDocumentRaw = Schema.decodeUnknownEffect(ExportDocumentRawSchema);
const decodePlaylistRaw = Schema.decodeUnknownOption(ExportPlaylistRawSchema);
const decodeTrackRaw = Schema.decodeUnknownOption(ExportTrackSchema);

const parseDocument = (text: string) =>
  Effect.gen(function* () {
    const raw = yield* decodeDocumentRaw(text).pipe(
      Effect.mapError(() =>
        httpError({
          status: 422,
          code: "invalid_import_format",
          detail: "Export must be valid JSON with a playlists array",
        }),
      ),
    );
    const playlists: ExportPlaylist[] = [];
    for (const entry of raw.playlists) {
      const playlist = decodePlaylistRaw(entry);
      if (Option.isNone(playlist)) continue;
      const parsedTracks = playlist.value.tracks.flatMap((candidate) =>
        Option.match(decodeTrackRaw(candidate), {
          onNone: () => [],
          onSome: (track) => [track],
        }),
      );
      playlists.push({ name: playlist.value.name, tracks: parsedTracks });
    }
    return playlists;
  });

const findResolved = (track: ExportTrack) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if (track.isrc !== null && track.isrc !== undefined) {
      const byIsrc = yield* sql<{ id: string }>`
        SELECT id FROM tracks WHERE isrc = ${track.isrc} LIMIT 2`;
      const [first] = byIsrc;
      if (byIsrc.length === 1 && first !== undefined)
        return { kind: "found" as const, id: first.id };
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
    const [first] = byTitleArtist;
    if (byTitleArtist.length === 1 && first !== undefined) {
      return { kind: "found" as const, id: first.id };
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
        catch: () =>
          httpError({
            status: 422,
            code: "import_source_missing",
            detail: "Import file is not readable",
          }),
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
      return yield* Effect.fail(
        httpError({ status: 422, code: "import_failed", detail: "YouTube Music import failed" }),
      );
    }
    return result.success;
  });
