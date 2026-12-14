import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { HttpError, httpError } from "../http/problem.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import { requireOwnedFolder } from "./playlist-folders.ts";
import { runQuery, runQueryTrackSummaries } from "../library/query.ts";
import { tracksByIds, type TrackDto } from "../library/read.ts";

export type PlaylistMode = "manual" | "auto" | "hybrid";
export type ItemOrigin = "manual" | "pin" | "exclusion";

export interface Playlist {
  readonly id: string;
  readonly ownerId: string;
  readonly name: string;
  readonly description: string | null;
  readonly mode: PlaylistMode;
  readonly rule: string | null;
  readonly frozen: boolean;
  readonly coverId: string | null;
  readonly itemCount: number;
  readonly durationMs: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly sortHint: string;
  readonly folderId: string | null;
}

export interface PlaylistItemDetail {
  readonly trackId: string;
  readonly position: number;
  readonly origin: ItemOrigin;
  readonly addedAt: string;
  readonly addedBy: string | null;
  readonly track: TrackDto;
}

interface PlaylistRow {
  readonly id: string;
  readonly owner_id: string;
  readonly name: string;
  readonly description: string | null;
  readonly mode: PlaylistMode;
  readonly rule: string | null;
  readonly frozen: number;
  readonly cover_id: string | null;
  readonly sort_hint: string;
  readonly created_at: string;
  readonly updated_at: string;
  readonly folder_id: string | null;
}

interface StoredItemRow {
  readonly track_id: string;
  readonly position: number;
  readonly origin: ItemOrigin;
  readonly added_at: string;
  readonly added_by: string | null;
}

const playlistSelect = `
  SELECT id, owner_id, name, description, mode, rule, frozen, cover_id, sort_hint, created_at, updated_at, folder_id
  FROM playlists`;

const toBase = (row: PlaylistRow) => ({
  id: row.id,
  ownerId: row.owner_id,
  name: row.name,
  description: row.description,
  mode: row.mode,
  rule: row.rule,
  frozen: row.frozen === 1,
  coverId: row.cover_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  sortHint: row.sort_hint,
  folderId: row.folder_id,
});

const storedItems = (playlistId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<StoredItemRow>`
      SELECT track_id, position, origin, added_at, added_by
      FROM playlist_items WHERE playlist_id = ${playlistId}
      ORDER BY position`;
    return rows;
  });

const ruleTracks = (input: {
  readonly rule: string;
  readonly sortHint: string;
  readonly ownerId: string;
}) =>
  Effect.gen(function* () {
    const query = input.sortHint === "manual" ? input.rule : `${input.rule} sort:${input.sortHint}`;
    const result = yield* runQuery({ query, limit: 500, offset: 0, userId: input.ownerId });
    return result.items;
  });

const detailFor = (input: {
  readonly tracks: ReadonlyArray<TrackDto>;
  readonly overrides: ReadonlyMap<string, StoredItemRow>;
  readonly fallback: { readonly addedAt: string; readonly addedBy: string | null };
}): ReadonlyArray<PlaylistItemDetail> =>
  input.tracks.flatMap((track, index) => {
    const stored = input.overrides.get(track.id);
    return [
      {
        trackId: track.id,
        position: stored?.position ?? index,
        origin: stored?.origin ?? "manual",
        addedAt: stored?.added_at ?? input.fallback.addedAt,
        addedBy: stored?.added_by ?? input.fallback.addedBy,
        track,
      },
    ];
  });

const resolve = (row: PlaylistRow) =>
  Effect.gen(function* () {
    const base = toBase(row);
    if (row.mode === "manual" || row.rule === null) {
      const items = yield* storedItems(row.id);
      const manual = items.filter((item) => item.origin === "manual");
      const byId = new Map(manual.map((item) => [item.track_id, item]));
      const tracks = yield* tracksByIds(
        manual.map((item) => item.track_id),
        row.owner_id,
      );
      const details = detailFor({
        tracks,
        overrides: byId,
        fallback: { addedAt: row.created_at, addedBy: row.owner_id },
      });
      return { ...base, items: details };
    }

    const tracks = yield* ruleTracks({
      rule: row.rule,
      sortHint: row.sort_hint,
      ownerId: row.owner_id,
    });
    const items = yield* storedItems(row.id);
    const pins = items.filter((item) => item.origin === "pin");
    const exclusions = new Set(
      items.filter((item) => item.origin === "exclusion").map((item) => item.track_id),
    );
    const pinIds = new Set(pins.map((item) => item.track_id));
    const autoTracks = tracks.filter((track) => !exclusions.has(track.id) && !pinIds.has(track.id));
    const autoDetails = detailFor({
      tracks: autoTracks,
      overrides: new Map(),
      fallback: { addedAt: row.updated_at, addedBy: row.owner_id },
    });
    const pinById = new Map(pins.map((item) => [item.track_id, item]));
    const pinTracks = yield* tracksByIds(
      pins.map((item) => item.track_id),
      row.owner_id,
    );
    const pinDetails = detailFor({
      tracks: pinTracks,
      overrides: pinById,
      fallback: { addedAt: row.updated_at, addedBy: row.owner_id },
    });
    return { ...base, items: [...pinDetails, ...autoDetails] };
  });

const manualCountsFor = (playlistIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const counts = new Map<string, { readonly itemCount: number; readonly durationMs: number }>();
    if (playlistIds.length === 0) return counts;
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ playlist_id: string; item_count: number; duration_ms: number }>`
      SELECT pi.playlist_id, COUNT(*) AS item_count, COALESCE(SUM(t.duration_ms), 0) AS duration_ms
      FROM playlist_items pi
      JOIN tracks t ON t.id = pi.track_id
      WHERE pi.origin = 'manual'
        AND pi.playlist_id IN (SELECT value FROM json_each(${JSON.stringify(playlistIds)}))
      GROUP BY pi.playlist_id`;
    for (const row of rows) {
      counts.set(row.playlist_id, { itemCount: row.item_count, durationMs: row.duration_ms });
    }
    return counts;
  });

const withSmartCounts = (row: PlaylistRow) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rule = row.rule ?? "";
    const query = row.sort_hint === "manual" ? rule : `${rule} sort:${row.sort_hint}`;
    const autoRows = yield* runQueryTrackSummaries({
      query,
      limit: 500,
      offset: 0,
      userId: row.owner_id,
    });
    const stored = yield* sql<{ track_id: string; origin: ItemOrigin; duration_ms: number }>`
      SELECT pi.track_id, pi.origin, t.duration_ms
      FROM playlist_items pi
      JOIN tracks t ON t.id = pi.track_id
      WHERE pi.playlist_id = ${row.id}
        AND pi.origin IN ('pin', 'exclusion')`;
    const exclusions = new Set<string>();
    const pinIds = new Set<string>();
    let itemCount = 0;
    let durationMs = 0;
    for (const item of stored) {
      if (item.origin === "exclusion") {
        exclusions.add(item.track_id);
      } else if (item.origin === "pin") {
        pinIds.add(item.track_id);
        itemCount += 1;
        durationMs += item.duration_ms;
      }
    }
    for (const track of autoRows) {
      if (!exclusions.has(track.id) && !pinIds.has(track.id)) {
        itemCount += 1;
        durationMs += track.duration_ms;
      }
    }
    return {
      ...toBase(row),
      itemCount,
      durationMs,
    };
  });

const withCounts = (
  row: PlaylistRow,
  manualCounts?: ReadonlyMap<string, { readonly itemCount: number; readonly durationMs: number }>,
) =>
  Effect.gen(function* () {
    if (row.mode === "manual" || row.rule === null) {
      const preloaded = manualCounts?.get(row.id);
      if (preloaded !== undefined) {
        return { ...toBase(row), itemCount: preloaded.itemCount, durationMs: preloaded.durationMs };
      }
      if (manualCounts !== undefined) {
        return { ...toBase(row), itemCount: 0, durationMs: 0 };
      }
      const single = yield* manualCountsFor([row.id]);
      const stats = single.get(row.id);
      return {
        ...toBase(row),
        itemCount: stats?.itemCount ?? 0,
        durationMs: stats?.durationMs ?? 0,
      };
    }
    return yield* withSmartCounts(row);
  });

const withMetadataCounts = (
  row: PlaylistRow,
  manualCounts?: ReadonlyMap<string, { readonly itemCount: number; readonly durationMs: number }>,
) =>
  withCounts(row, manualCounts).pipe(
    Effect.catch((error) =>
      error instanceof HttpError && error.status === 422 && error.code === "invalid_query"
        ? Effect.succeed({ ...toBase(row), itemCount: 0, durationMs: 0 })
        : Effect.fail(error),
    ),
  );

export const playlistById = (ownerId: string, playlistId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<PlaylistRow>`
      ${sql.literal(playlistSelect)} WHERE id = ${playlistId} AND owner_id = ${ownerId}`;
    return Option.fromUndefinedOr(rows[0]);
  });

export const getPlaylist = (ownerId: string, playlistId: string) =>
  Effect.gen(function* () {
    const row = yield* playlistById(ownerId, playlistId);
    if (Option.isNone(row)) return Option.none<Playlist>();
    return Option.some(yield* withMetadataCounts(row.value));
  });

export const getResolved = (ownerId: string, playlistId: string) =>
  Effect.gen(function* () {
    const row = yield* playlistById(ownerId, playlistId);
    if (Option.isNone(row))
      return Option.none<{ playlist: Playlist; items: ReadonlyArray<PlaylistItemDetail> }>();
    const resolved = yield* resolve(row.value);
    const durationMs = resolved.items.reduce((sum, item) => sum + item.track.durationMs, 0);
    return Option.some({
      playlist: {
        ...toBase(row.value),
        itemCount: resolved.items.length,
        durationMs,
      },
      items: resolved.items,
    });
  });

export const listPlaylists = (input: {
  readonly ownerId: string;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const sorts: Record<string, string> = {
      name: "name COLLATE NOCASE ASC",
      "-name": "name COLLATE NOCASE DESC",
      createdAt: "created_at ASC",
      "-createdAt": "created_at DESC",
      updatedAt: "updated_at ASC",
      "-updatedAt": "updated_at DESC",
    };
    const sortKey = input.sort ?? "-updatedAt";
    const countsFirst = sortKey === "itemCount" || sortKey === "-itemCount";
    const clause = countsFirst ? "updated_at DESC" : sorts[sortKey];
    if (clause === undefined) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_sort", detail: `Unknown sort value: ${sortKey}` }),
      );
    }
    if (!countsFirst) {
      const pageRows = yield* sql<PlaylistRow>`
        ${sql.literal(playlistSelect)} WHERE owner_id = ${input.ownerId}
        ORDER BY ${sql.unsafe(clause)}
        LIMIT ${input.limit} OFFSET ${input.offset}`;
      const total =
        pageRows.length < input.limit && input.offset === 0
          ? pageRows.length
          : ((yield* sql<{ total: number }>`
              SELECT COUNT(*) AS total FROM playlists WHERE owner_id = ${input.ownerId}`)[0]
              ?.total ?? 0);
      const manualIds = pageRows
        .filter((row) => row.mode === "manual" || row.rule === null)
        .map((row) => row.id);
      const manualCounts = yield* manualCountsFor(manualIds);
      const items = yield* Effect.forEach(pageRows, (row) => withMetadataCounts(row, manualCounts));
      return {
        items,
        total,
        limit: input.limit,
        offset: input.offset,
      };
    }

    const rows = yield* sql<PlaylistRow>`
      ${sql.literal(playlistSelect)} WHERE owner_id = ${input.ownerId}
      ORDER BY ${sql.unsafe(clause)}`;
    const manualIds = rows
      .filter((row) => row.mode === "manual" || row.rule === null)
      .map((row) => row.id);
    const manualCounts = yield* manualCountsFor(manualIds);
    const counted = yield* Effect.forEach(rows, (row) => withMetadataCounts(row, manualCounts));
    const sorted = [...counted].sort((left, right) =>
      sortKey === "itemCount" ? left.itemCount - right.itemCount : right.itemCount - left.itemCount,
    );
    return {
      items: sorted.slice(input.offset, input.offset + input.limit),
      total: sorted.length,
      limit: input.limit,
      offset: input.offset,
    };
  });

const assertRule = (mode: PlaylistMode, rule: string | null) => {
  if (mode === "manual") {
    if (rule !== null && rule.length > 0) {
      return Effect.fail(
        httpError({
          status: 422,
          code: "invalid_playlist_mode",
          detail: "A manual playlist cannot carry a rule",
        }),
      );
    }
    return Effect.void;
  }
  if (rule === null || rule.trim().length === 0) {
    return Effect.fail(
      httpError({
        status: 422,
        code: "invalid_playlist_mode",
        detail: "Auto and hybrid playlists require a rule",
      }),
    );
  }
  return Effect.void;
};

export const createPlaylist = (input: {
  readonly ownerId: string;
  readonly name: string;
  readonly description: string | null;
  readonly mode: PlaylistMode;
  readonly rule: string | null;
  readonly coverId: string | null;
  readonly sortHint: string | null;
  readonly folderId?: string | null;
  readonly items: ReadonlyArray<{
    readonly trackId: string;
    readonly position: number | null;
    readonly origin: ItemOrigin;
  }>;
}) =>
  Effect.gen(function* () {
    yield* assertRule(input.mode, input.rule);
    if (input.mode === "manual") {
      for (const item of input.items) {
        if (item.origin !== "manual") {
          return yield* Effect.fail(
            httpError({
              status: 422,
              code: "invalid_playlist_mode",
              detail: "Manual playlists only accept manual items",
            }),
          );
        }
      }
    }
    const folderId = input.folderId ?? null;
    yield* requireOwnedFolder({ ownerId: input.ownerId, folderId });
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const id = uuidv7();
        const timestamp = nowIso();
        yield* sql`
          INSERT INTO playlists (id, owner_id, name, description, mode, rule, frozen, cover_id, sort_hint, created_at, updated_at, folder_id)
          VALUES (${id}, ${input.ownerId}, ${input.name}, ${input.description}, ${input.mode},
            ${input.rule}, 0, ${input.coverId}, ${input.sortHint ?? "manual"}, ${timestamp}, ${timestamp}, ${folderId})`;
        let position = 0;
        for (const item of input.items) {
          yield* sql`
            INSERT OR REPLACE INTO playlist_items (playlist_id, track_id, position, origin, added_by, added_at)
            VALUES (${id}, ${item.trackId}, ${item.position ?? position}, ${item.origin}, ${input.ownerId}, ${timestamp})`;
          position += 1;
        }
        const row = yield* playlistById(input.ownerId, id);
        if (Option.isNone(row)) return Option.none<Playlist>();
        return Option.some(yield* withCounts(row.value));
      }),
    );
  });

export const updatePlaylist = (input: {
  readonly ownerId: string;
  readonly playlistId: string;
  readonly name: string | undefined;
  readonly description: string | null | undefined;
  readonly mode: PlaylistMode | undefined;
  readonly rule: string | null | undefined;
  readonly coverId: string | null | undefined;
  readonly sortHint: string | undefined;
  readonly folderId?: string | null;
  readonly ifUnmodifiedSinceMs?: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const existing = yield* playlistById(input.ownerId, input.playlistId);
        if (Option.isNone(existing)) return Option.none<Playlist>();
        const current = existing.value;
        if (input.ifUnmodifiedSinceMs !== undefined) {
          const currentMs = Date.parse(current.updated_at);
          if (
            Number.isFinite(currentMs) &&
            Math.floor(currentMs / 1000) > Math.floor(input.ifUnmodifiedSinceMs / 1000)
          ) {
            return yield* Effect.fail(
              httpError({
                status: 409,
                code: "stale_write",
                detail: "Playlist was modified after If-Unmodified-Since",
              }),
            );
          }
        }
        const mode = input.mode ?? current.mode;
        const rule = input.rule === undefined ? current.rule : input.rule;
        const sortHint = input.sortHint ?? current.sort_hint;
        const resolutionChanged =
          mode !== current.mode || rule !== current.rule || sortHint !== current.sort_hint;
        if (resolutionChanged) yield* assertRule(mode, rule);
        const folderId = input.folderId === undefined ? current.folder_id : input.folderId;
        if (folderId !== current.folder_id) {
          yield* requireOwnedFolder({ ownerId: input.ownerId, folderId });
        }
        yield* sql`
          UPDATE playlists SET
            name = ${input.name ?? current.name},
            description = ${input.description === undefined ? current.description : input.description},
            mode = ${mode},
            rule = ${rule},
            cover_id = ${input.coverId === undefined ? current.cover_id : input.coverId},
            sort_hint = ${sortHint},
            folder_id = ${folderId},
            updated_at = ${nowIso()}
          WHERE id = ${input.playlistId} AND owner_id = ${input.ownerId}`;
        const updated = yield* playlistById(input.ownerId, input.playlistId);
        if (Option.isNone(updated)) return Option.none<Playlist>();
        return Option.some(
          yield* resolutionChanged ? withCounts(updated.value) : withMetadataCounts(updated.value),
        );
      }),
    );
  });

export const deletePlaylist = (ownerId: string, playlistId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`
      SELECT id FROM playlists WHERE id = ${playlistId} AND owner_id = ${ownerId}`;
    if (rows.length === 0) return false;
    yield* sql`DELETE FROM playlists WHERE id = ${playlistId} AND owner_id = ${ownerId}`;
    return true;
  });

const ensureTrack = (trackId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`SELECT id FROM tracks WHERE id = ${trackId}`;
    if (rows.length === 0) {
      return yield* Effect.fail(
        httpError({ status: 404, code: "track_not_found", detail: "Unknown track" }),
      );
    }
  });

const conflicting = (input: {
  readonly playlistId: string;
  readonly trackId: string;
  readonly origin: ItemOrigin;
}) =>
  Effect.gen(function* () {
    if (input.origin === "manual") return;
    const opposite = input.origin === "pin" ? "exclusion" : "pin";
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ origin: string }>`
      SELECT origin FROM playlist_items WHERE playlist_id = ${input.playlistId} AND track_id = ${input.trackId} AND origin = ${opposite}`;
    if (rows.length > 0) {
      return yield* Effect.fail(
        httpError({ status: 409, code: "conflicting_item", detail: "Pin and exclusion collide" }),
      );
    }
  });

export const addPlaylistItem = (input: {
  readonly ownerId: string;
  readonly playlistId: string;
  readonly trackId: string;
  readonly position: number | null;
  readonly origin: ItemOrigin;
}) =>
  Effect.gen(function* () {
    const row = yield* playlistById(input.ownerId, input.playlistId);
    if (Option.isNone(row)) return Option.none<PlaylistItemDetail>();
    if (row.value.mode === "manual" && input.origin !== "manual") {
      return yield* Effect.fail(
        httpError({
          status: 422,
          code: "invalid_playlist_mode",
          detail: "Manual playlists only accept manual items",
        }),
      );
    }
    yield* ensureTrack(input.trackId);
    yield* conflicting(input);
    const sql = yield* SqlClient.SqlClient;
    const position =
      input.position ??
      (yield* sql<{ next: number }>`
        SELECT COALESCE(MAX(position), -1) + 1 AS next FROM playlist_items WHERE playlist_id = ${input.playlistId}`)[0]
        ?.next ??
      0;
    const timestamp = nowIso();
    yield* sql`
      INSERT OR REPLACE INTO playlist_items (playlist_id, track_id, position, origin, added_by, added_at)
      VALUES (${input.playlistId}, ${input.trackId}, ${position}, ${input.origin}, ${input.ownerId}, ${timestamp})`;
    const tracks = yield* tracksByIds([input.trackId], input.ownerId);
    const track = tracks[0];
    if (track === undefined) return Option.none<PlaylistItemDetail>();
    return Option.some({
      trackId: input.trackId,
      position,
      origin: input.origin,
      addedAt: timestamp,
      addedBy: input.ownerId,
      track,
    } satisfies PlaylistItemDetail);
  });

export const updatePlaylistItem = (input: {
  readonly ownerId: string;
  readonly playlistId: string;
  readonly trackId: string;
  readonly position: number | null;
  readonly origin: ItemOrigin | null;
}) =>
  Effect.gen(function* () {
    const row = yield* playlistById(input.ownerId, input.playlistId);
    if (Option.isNone(row)) return Option.none<PlaylistItemDetail>();
    if (input.origin !== null) {
      if (row.value.mode === "manual" && input.origin !== "manual") {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_playlist_mode",
            detail: "Manual playlists only accept manual items",
          }),
        );
      }
      yield* conflicting({
        playlistId: input.playlistId,
        trackId: input.trackId,
        origin: input.origin,
      });
    }
    const sql = yield* SqlClient.SqlClient;
    const current = yield* sql<StoredItemRow>`
      SELECT track_id, position, origin, added_at, added_by
      FROM playlist_items WHERE playlist_id = ${input.playlistId} AND track_id = ${input.trackId}`;
    const existing = current[0];
    if (existing === undefined) {
      return yield* Effect.fail(
        httpError({
          status: 404,
          code: "item_not_found",
          detail: "Track is not stored in this playlist",
        }),
      );
    }
    yield* sql`
      UPDATE playlist_items SET position = ${input.position ?? existing.position},
        origin = ${input.origin ?? existing.origin}
      WHERE playlist_id = ${input.playlistId} AND track_id = ${input.trackId}`;
    const tracks = yield* tracksByIds([input.trackId], input.ownerId);
    const track = tracks[0];
    if (track === undefined) return Option.none<PlaylistItemDetail>();
    return Option.some({
      trackId: input.trackId,
      position: input.position ?? existing.position,
      origin: input.origin ?? existing.origin,
      addedAt: existing.added_at,
      addedBy: existing.added_by,
      track,
    } satisfies PlaylistItemDetail);
  });

export const removePlaylistItem = (input: {
  readonly ownerId: string;
  readonly playlistId: string;
  readonly trackId: string;
}) =>
  Effect.gen(function* () {
    const row = yield* playlistById(input.ownerId, input.playlistId);
    if (Option.isNone(row)) return false;
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ track_id: string }>`
      SELECT track_id FROM playlist_items WHERE playlist_id = ${input.playlistId} AND track_id = ${input.trackId}`;
    if (rows.length === 0) return false;
    yield* sql`DELETE FROM playlist_items WHERE playlist_id = ${input.playlistId} AND track_id = ${input.trackId}`;
    return true;
  });

export const resolvePlaylist = (ownerId: string, playlistId: string) =>
  Effect.gen(function* () {
    const resolved = yield* getResolved(ownerId, playlistId);
    if (Option.isNone(resolved))
      return Option.none<{
        playlistId: string;
        mode: PlaylistMode;
        items: ReadonlyArray<PlaylistItemDetail>;
        itemCount: number;
        durationMs: number;
      }>();
    return Option.some({
      playlistId,
      mode: resolved.value.playlist.mode,
      items: resolved.value.items,
      itemCount: resolved.value.items.length,
      durationMs: resolved.value.playlist.durationMs,
    });
  });

export const freezePlaylist = (ownerId: string, playlistId: string) =>
  Effect.gen(function* () {
    const row = yield* playlistById(ownerId, playlistId);
    if (Option.isNone(row)) return Option.none<Playlist>();
    if (row.value.mode === "manual") {
      const counted = yield* withCounts(row.value);
      return Option.some(counted);
    }
    const resolved = yield* getResolved(ownerId, playlistId);
    if (Option.isNone(resolved)) return Option.none<Playlist>();
    const sql = yield* SqlClient.SqlClient;
    const timestamp = nowIso();
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`DELETE FROM playlist_items WHERE playlist_id = ${playlistId}`;
        let position = 0;
        for (const item of resolved.value.items) {
          yield* sql`
            INSERT OR REPLACE INTO playlist_items (playlist_id, track_id, position, origin, added_by, added_at)
            VALUES (${playlistId}, ${item.trackId}, ${position}, 'manual', ${ownerId}, ${timestamp})`;
          position += 1;
        }
        yield* sql`
          UPDATE playlists SET mode = 'manual', rule = NULL, frozen = 1, sort_hint = 'manual',
            updated_at = ${timestamp}
          WHERE id = ${playlistId} AND owner_id = ${ownerId}`;
      }),
    );
    const frozenRow = yield* playlistById(ownerId, playlistId);
    if (Option.isNone(frozenRow)) return Option.none<Playlist>();
    const counted = yield* withCounts(frozenRow.value);
    return Option.some(counted);
  });
