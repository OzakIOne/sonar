import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import { nowIso, uuidv7 } from "../ids.ts";

export interface PlaylistFolder {
  readonly id: string;
  readonly ownerId: string;
  readonly name: string;
  readonly position: number;
  readonly playlistCount: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface FolderRow {
  readonly id: string;
  readonly owner_id: string;
  readonly name: string;
  readonly position: number;
  readonly playlist_count: number;
  readonly created_at: string;
  readonly updated_at: string;
}

const folderSelect = `
  SELECT f.id, f.owner_id, f.name, f.position, f.created_at, f.updated_at,
    (SELECT COUNT(*) FROM playlists p WHERE p.folder_id = f.id) AS playlist_count
  FROM playlist_folders f`;

const folderOrder = "f.position ASC, f.created_at ASC, f.id ASC";

const toFolder = (row: FolderRow): PlaylistFolder => ({
  id: row.id,
  ownerId: row.owner_id,
  name: row.name,
  position: row.position,
  playlistCount: row.playlist_count,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const playlistFolderNotFound = () =>
  httpError({ status: 404, code: "playlist_folder_not_found", detail: "Unknown playlist folder" });

export const getFolder = Effect.fn("PlaylistFolders.get")(function* (input: {
  readonly ownerId: string;
  readonly folderId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<FolderRow>`
    ${sql.literal(folderSelect)} WHERE f.id = ${input.folderId} AND f.owner_id = ${input.ownerId}`;
  return Option.map(Option.fromUndefinedOr(rows[0]), toFolder);
});

export const requireOwnedFolder = Effect.fn("PlaylistFolders.requireOwned")(function* (input: {
  readonly ownerId: string;
  readonly folderId: string | null;
}) {
  if (input.folderId === null) return;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ id: string }>`
    SELECT id FROM playlist_folders WHERE id = ${input.folderId} AND owner_id = ${input.ownerId}`;
  if (rows.length === 0) return yield* Effect.fail(playlistFolderNotFound());
});

export const listFolders = Effect.fn("PlaylistFolders.list")(function* (input: {
  readonly ownerId: string;
  readonly limit: number;
  readonly offset: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<FolderRow>`
    ${sql.literal(folderSelect)} WHERE f.owner_id = ${input.ownerId}
    ORDER BY ${sql.literal(folderOrder)}
    LIMIT ${input.limit} OFFSET ${input.offset}`;
  const counted = yield* sql<{ total: number }>`
    SELECT COUNT(*) AS total FROM playlist_folders WHERE owner_id = ${input.ownerId}`;
  return {
    items: rows.map(toFolder),
    total: counted[0]?.total ?? 0,
    limit: input.limit,
    offset: input.offset,
  };
});

export const createFolder = Effect.fn("PlaylistFolders.create")(function* (input: {
  readonly ownerId: string;
  readonly name: string;
  readonly position: number | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const id = uuidv7();
  const timestamp = nowIso();
  yield* sql`
    INSERT INTO playlist_folders (id, owner_id, name, position, created_at, updated_at)
    SELECT ${id}, ${input.ownerId}, ${input.name},
      COALESCE(${input.position ?? null}, (SELECT MAX(position) + 1 FROM playlist_folders WHERE owner_id = ${input.ownerId}), 0),
      ${timestamp}, ${timestamp}`;
  const created = yield* getFolder({ ownerId: input.ownerId, folderId: id });
  if (Option.isNone(created)) {
    return yield* Effect.fail(
      httpError({ status: 500, code: "internal_error", detail: "Playlist folder not created" }),
    );
  }
  return created.value;
});

export const updateFolder = Effect.fn("PlaylistFolders.update")(function* (input: {
  readonly ownerId: string;
  readonly folderId: string;
  readonly name: string | undefined;
  readonly position: number | undefined;
}) {
  const sql = yield* SqlClient.SqlClient;
  const existing = yield* getFolder({ ownerId: input.ownerId, folderId: input.folderId });
  if (Option.isNone(existing)) return Option.none<PlaylistFolder>();
  yield* sql`
    UPDATE playlist_folders SET
      name = ${input.name ?? existing.value.name},
      position = ${input.position ?? existing.value.position},
      updated_at = ${nowIso()}
    WHERE id = ${input.folderId} AND owner_id = ${input.ownerId}`;
  return yield* getFolder({ ownerId: input.ownerId, folderId: input.folderId });
});

export const deleteFolder = Effect.fn("PlaylistFolders.delete")(function* (input: {
  readonly ownerId: string;
  readonly folderId: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        UPDATE playlists SET folder_id = NULL
        WHERE folder_id = ${input.folderId} AND owner_id = ${input.ownerId}`;
      const removed = yield* sql<{ id: string }>`
        DELETE FROM playlist_folders WHERE id = ${input.folderId} AND owner_id = ${input.ownerId}
        RETURNING id`;
      return removed.length > 0;
    }),
  );
});
