import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { splitStatements } from "./split-statements.ts";

const albumArtistNames = (albumId: string): string =>
  `coalesce((SELECT group_concat(a.name, ' ') FROM album_artists aa JOIN artists a ON a.id = aa.artist_id WHERE aa.album_id = ${albumId}), '')`;

export const searchIndexSql = `
CREATE VIRTUAL TABLE IF NOT EXISTS albums_fts USING fts5 (title, artists, tokenize = 'unicode61 remove_diacritics 2');
CREATE VIRTUAL TABLE IF NOT EXISTS artists_fts USING fts5 (name, tokenize = 'unicode61 remove_diacritics 2');

CREATE TRIGGER IF NOT EXISTS albums_fts_insert AFTER INSERT ON albums BEGIN
  INSERT INTO albums_fts (rowid, title, artists) VALUES (new.rowid, new.title, ${albumArtistNames("new.id")});
END;

CREATE TRIGGER IF NOT EXISTS albums_fts_delete AFTER DELETE ON albums BEGIN
  DELETE FROM albums_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER IF NOT EXISTS albums_fts_update AFTER UPDATE OF title ON albums BEGIN
  UPDATE albums_fts SET title = new.title WHERE rowid = new.rowid;
END;

CREATE TRIGGER IF NOT EXISTS album_artists_fts_insert AFTER INSERT ON album_artists BEGIN
  UPDATE albums_fts SET artists = ${albumArtistNames("new.album_id")}
  WHERE rowid = (SELECT rowid FROM albums WHERE id = new.album_id);
END;

CREATE TRIGGER IF NOT EXISTS album_artists_fts_delete AFTER DELETE ON album_artists BEGIN
  UPDATE albums_fts SET artists = ${albumArtistNames("old.album_id")}
  WHERE rowid = (SELECT rowid FROM albums WHERE id = old.album_id);
END;

CREATE TRIGGER IF NOT EXISTS artists_fts_insert AFTER INSERT ON artists BEGIN
  INSERT INTO artists_fts (rowid, name) VALUES (new.rowid, new.name);
END;

CREATE TRIGGER IF NOT EXISTS artists_fts_delete AFTER DELETE ON artists BEGIN
  DELETE FROM artists_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER IF NOT EXISTS artists_fts_update AFTER UPDATE OF name ON artists BEGIN
  UPDATE artists_fts SET name = new.name WHERE rowid = new.rowid;
  UPDATE albums_fts
  SET artists = ${albumArtistNames("(SELECT al.id FROM albums al WHERE al.rowid = albums_fts.rowid)")}
  WHERE rowid IN (SELECT al.rowid FROM albums al JOIN album_artists aa ON aa.album_id = al.id WHERE aa.artist_id = new.id);
END;
`;

const rebuildSql = `
DELETE FROM albums_fts;
INSERT INTO albums_fts (rowid, title, artists)
  SELECT al.rowid, al.title, ${albumArtistNames("al.id")} FROM albums al;
DELETE FROM artists_fts;
INSERT INTO artists_fts (rowid, name) SELECT rowid, name FROM artists;
`;

const searchIndexObjects = [
  "artists_fts_update",
  "artists_fts_delete",
  "artists_fts_insert",
  "album_artists_fts_delete",
  "album_artists_fts_insert",
  "albums_fts_update",
  "albums_fts_delete",
  "albums_fts_insert",
] as const;

export const createSearchIndex = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const statement of splitStatements(`${searchIndexSql}\n${rebuildSql}`)) {
    yield* sql.unsafe(statement);
  }
});

export const dropSearchIndex = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  for (const trigger of searchIndexObjects) {
    yield* sql.unsafe(`DROP TRIGGER IF EXISTS ${trigger}`);
  }
  yield* sql.unsafe("DROP TABLE IF EXISTS artists_fts");
  yield* sql.unsafe("DROP TABLE IF EXISTS albums_fts");
});
