import { Effect, Option, Predicate } from "effect";
import { SqlClient } from "effect/sql";
import { httpError } from "../http/problem.ts";
import { nowIso, uuidv7 } from "../ids.ts";

export const SCALAR_FACETS: ReadonlySet<string> = new Set([
  "energie",
  "bpm",
  "version",
  "langue",
  "epoque",
]);

export type TargetType = "track" | "album" | "artist";
export type TagSource = "manual" | "auto" | "import";

interface TagRow {
  readonly id: string;
  readonly facet: string;
  readonly slug: string;
  readonly name: string;
  readonly color: string | null;
  readonly hidden: number;
  readonly value_type: string;
  readonly created_at: string;
}

export interface Tag {
  readonly id: string;
  readonly facet: string;
  readonly slug: string;
  readonly name: string;
  readonly color: string | null;
  readonly hidden: boolean;
  readonly valueType: string;
  readonly parents: ReadonlyArray<string>;
  readonly aliases: ReadonlyArray<string>;
  readonly createdAt: string;
}

export interface AssertionView {
  readonly tag: Tag;
  readonly value: string | number | null;
  readonly source: TagSource;
  readonly inherited: boolean;
  readonly via: { readonly type: TargetType; readonly id: string } | null;
}

const tagSelect = `
  SELECT t.id, f.key AS facet, t.slug, t.name, t.color, t.hidden, f.value_type, t.created_at
  FROM tags t JOIN facets f ON f.id = t.facet_id`;

const loadTagChildren = (tagIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const parents = new Map<string, string[]>();
    const aliases = new Map<string, string[]>();
    if (tagIds.length === 0) return { parents, aliases };
    const sql = yield* SqlClient.SqlClient;
    const parentRows = yield* sql<{ child_id: string; parent_id: string }>`
      SELECT child_id, parent_id FROM tag_parents
      WHERE child_id IN (SELECT value FROM json_each(${JSON.stringify(tagIds)}))`;
    for (const row of parentRows) {
      const list = parents.get(row.child_id) ?? [];
      list.push(row.parent_id);
      parents.set(row.child_id, list);
    }
    const aliasRows = yield* sql<{ tag_id: string; alias: string }>`
      SELECT tag_id, alias FROM tag_aliases
      WHERE tag_id IN (SELECT value FROM json_each(${JSON.stringify(tagIds)})) ORDER BY alias`;
    for (const row of aliasRows) {
      const list = aliases.get(row.tag_id) ?? [];
      list.push(row.alias);
      aliases.set(row.tag_id, list);
    }
    return { parents, aliases };
  });

const toTag = (
  row: TagRow,
  children: {
    readonly parents: Map<string, ReadonlyArray<string>>;
    readonly aliases: Map<string, ReadonlyArray<string>>;
  },
): Tag => ({
  id: row.id,
  facet: row.facet,
  slug: row.slug,
  name: row.name,
  color: row.color,
  hidden: row.hidden === 1,
  valueType: row.value_type,
  parents: children.parents.get(row.id) ?? [],
  aliases: children.aliases.get(row.id) ?? [],
  createdAt: row.created_at,
});

export const loadTags = (ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (ids.length === 0) return new Map<string, Tag>();
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<TagRow>`
      ${sql.literal(tagSelect)}
      WHERE t.id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
    const children = yield* loadTagChildren(ids);
    return new Map(rows.map((row) => [row.id, toTag(row, children)]));
  });

export const getTag = (tagId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<TagRow>`${sql.literal(tagSelect)} WHERE t.id = ${tagId}`;
    const row = rows[0];
    if (row === undefined) return Option.none<Tag>();
    const children = yield* loadTagChildren([tagId]);
    return Option.some(toTag(row, children));
  });

export const listTags = (input: {
  readonly facet: string | undefined;
  readonly q: string | undefined;
  readonly hidden: boolean | undefined;
  readonly parentId: string | undefined;
  readonly sort: string | undefined;
  readonly limit: number;
  readonly offset: number;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const sorts: Record<string, string> = {
      name: "t.name COLLATE NOCASE ASC",
      "-name": "t.name COLLATE NOCASE DESC",
      facet: "f.key ASC, t.name COLLATE NOCASE ASC",
      "-facet": "f.key DESC, t.name COLLATE NOCASE ASC",
      createdAt: "t.created_at ASC",
      "-createdAt": "t.created_at DESC",
    };
    const sortKey = input.sort ?? "name";
    const clause = sorts[sortKey];
    if (clause === undefined) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_sort", detail: `Unknown sort value: ${sortKey}` }),
      );
    }
    const rows = yield* sql<TagRow>`
      ${sql.literal(tagSelect)}
      WHERE (${input.facet ?? null} IS NULL OR f.key = ${input.facet ?? null})
        AND (${input.hidden === undefined ? null : input.hidden ? 1 : 0} IS NULL
             OR t.hidden = ${input.hidden === undefined ? null : input.hidden ? 1 : 0})
        AND (${input.parentId ?? null} IS NULL OR EXISTS (
          SELECT 1 FROM tag_parents p WHERE p.parent_id = ${input.parentId ?? null} AND p.child_id = t.id))
        AND (${input.q ?? null} IS NULL OR
          t.name LIKE ${input.q === undefined ? null : `%${input.q}%`} COLLATE NOCASE OR
          t.slug LIKE ${input.q === undefined ? null : `%${input.q}%`} COLLATE NOCASE OR
          EXISTS (SELECT 1 FROM tag_aliases a WHERE a.tag_id = t.id
                  AND a.alias LIKE ${input.q === undefined ? null : `%${input.q}%`} COLLATE NOCASE))
      ORDER BY ${sql.unsafe(clause)}
      LIMIT ${input.limit} OFFSET ${input.offset}`;
    const total = yield* sql<{ total: number }>`
      SELECT COUNT(*) AS total FROM tags t JOIN facets f ON f.id = t.facet_id
      WHERE (${input.facet ?? null} IS NULL OR f.key = ${input.facet ?? null})
        AND (${input.hidden === undefined ? null : input.hidden ? 1 : 0} IS NULL
             OR t.hidden = ${input.hidden === undefined ? null : input.hidden ? 1 : 0})
        AND (${input.parentId ?? null} IS NULL OR EXISTS (
          SELECT 1 FROM tag_parents p WHERE p.parent_id = ${input.parentId ?? null} AND p.child_id = t.id))
        AND (${input.q ?? null} IS NULL OR
          t.name LIKE ${input.q === undefined ? null : `%${input.q}%`} COLLATE NOCASE OR
          t.slug LIKE ${input.q === undefined ? null : `%${input.q}%`} COLLATE NOCASE OR
          EXISTS (SELECT 1 FROM tag_aliases a WHERE a.tag_id = t.id
                  AND a.alias LIKE ${input.q === undefined ? null : `%${input.q}%`} COLLATE NOCASE))`;
    const children = yield* loadTagChildren(rows.map((row) => row.id));
    return {
      items: rows.map((row) => toTag(row, children)),
      total: total[0]?.total ?? 0,
      limit: input.limit,
      offset: input.offset,
    };
  });

const facetIdOf = (facet: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`SELECT id FROM facets WHERE key = ${facet}`;
    const row = rows[0];
    if (row === undefined) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "unknown_facet", detail: `Unknown facet: ${facet}` }),
      );
    }
    return row.id;
  });

export const createTag = (input: {
  readonly facet: string;
  readonly slug: string;
  readonly name: string;
  readonly color: string | null;
  readonly hidden: boolean;
  readonly parents: ReadonlyArray<string>;
  readonly aliases: ReadonlyArray<string>;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = uuidv7();
    const created = yield* sql.withTransaction(
      Effect.gen(function* () {
        const facetId = yield* facetIdOf(input.facet);
        const existing = yield* sql<{ id: string }>`
          SELECT id FROM tags WHERE facet_id = ${facetId} AND slug = ${input.slug}`;
        if (existing.length > 0) {
          return yield* Effect.fail(
            httpError({
              status: 409,
              code: "slug_conflict",
              detail: "Slug already used in this facet",
            }),
          );
        }
        yield* sql`
          INSERT INTO tags (id, facet_id, slug, name, color, hidden, created_at)
          VALUES (${id}, ${facetId}, ${input.slug}, ${input.name}, ${input.color}, ${input.hidden ? 1 : 0}, ${nowIso()})`;
        for (const alias of input.aliases) {
          const duplicate = yield* sql<{
            tag_id: string;
          }>`SELECT tag_id FROM tag_aliases WHERE alias = ${alias} COLLATE NOCASE`;
          if (duplicate.length > 0) {
            return yield* Effect.fail(
              httpError({
                status: 409,
                code: "alias_conflict",
                detail: `Alias already used: ${alias}`,
              }),
            );
          }
          yield* sql`INSERT INTO tag_aliases (tag_id, alias, created_at) VALUES (${id}, ${alias}, ${nowIso()})`;
        }
        for (const parent of input.parents) {
          yield* sql`INSERT OR IGNORE INTO tag_parents (child_id, parent_id) VALUES (${id}, ${parent})`;
        }
        return yield* getTag(id);
      }),
    );
    if (Option.isNone(created)) {
      return yield* Effect.fail(
        httpError({ status: 500, code: "internal_error", detail: "Tag vanished after creation" }),
      );
    }
    return created.value;
  });

export const updateTag = (
  tagId: string,
  input: {
    readonly name: string | undefined;
    readonly color: string | null | undefined;
    readonly hidden: boolean | undefined;
  },
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const existing = yield* getTag(tagId);
    if (Option.isNone(existing)) return Option.none<Tag>();
    yield* sql`
      UPDATE tags SET
        name = ${input.name ?? existing.value.name},
        color = ${input.color === undefined ? existing.value.color : input.color},
        hidden = ${input.hidden === undefined ? (existing.value.hidden ? 1 : 0) : input.hidden ? 1 : 0}
      WHERE id = ${tagId}`;
    return yield* getTag(tagId);
  });

export const deleteTag = (tagId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: string }>`SELECT id FROM tags WHERE id = ${tagId}`;
    if (rows.length === 0) return false;
    yield* sql`DELETE FROM tags WHERE id = ${tagId}`;
    return true;
  });

export const addAlias = (tagId: string, alias: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const existing = yield* getTag(tagId);
    if (Option.isNone(existing)) return Option.none<Tag>();
    const byAlias = yield* sql<{ tag_id: string }>`
      SELECT tag_id FROM tag_aliases WHERE alias = ${alias} COLLATE NOCASE`;
    if (byAlias.length > 0) {
      return yield* Effect.fail(
        httpError({ status: 409, code: "alias_conflict", detail: "Alias already exists" }),
      );
    }
    yield* sql`INSERT INTO tag_aliases (tag_id, alias, created_at) VALUES (${tagId}, ${alias}, ${nowIso()})`;
    return yield* getTag(tagId);
  });

export const removeAlias = (tagId: string, alias: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ alias: string }>`
      SELECT alias FROM tag_aliases WHERE tag_id = ${tagId} AND alias = ${alias}`;
    if (rows.length === 0) return false;
    yield* sql`DELETE FROM tag_aliases WHERE tag_id = ${tagId} AND alias = ${alias}`;
    return true;
  });

const wouldCycle = (tagId: string, parents: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const visited = new Set<string>();
    const queue = [...parents];
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined || visited.has(current)) continue;
      if (current === tagId) return true;
      visited.add(current);
      const rows = yield* sql<{ parent_id: string }>`
        SELECT parent_id FROM tag_parents WHERE child_id = ${current}`;
      for (const row of rows) queue.push(row.parent_id);
    }
    return false;
  });

export const replaceParents = (tagId: string, parents: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const existing = yield* getTag(tagId);
        if (Option.isNone(existing)) return Option.none<Tag>();
        const cycle = yield* wouldCycle(tagId, parents);
        if (cycle) {
          return yield* Effect.fail(
            httpError({ status: 409, code: "parent_cycle", detail: "Parent set creates a cycle" }),
          );
        }
        yield* sql`DELETE FROM tag_parents WHERE child_id = ${tagId}`;
        for (const parent of parents) {
          yield* sql`INSERT OR IGNORE INTO tag_parents (child_id, parent_id) VALUES (${tagId}, ${parent})`;
        }
        return yield* getTag(tagId);
      }),
    );
  });

const ASSERTIONS_TABLE: Readonly<Record<TargetType, string>> = {
  track: "track_tags",
  album: "album_tags",
  artist: "artist_tags",
};

const TARGET_COLUMN: Readonly<Record<TargetType, string>> = {
  track: "track_id",
  album: "album_id",
  artist: "artist_id",
};

const ENTITY_TABLE: Readonly<Record<TargetType, string>> = {
  track: "tracks",
  album: "albums",
  artist: "artists",
};

const assertionsTable = (target: TargetType): string => ASSERTIONS_TABLE[target];

const targetColumn = (target: TargetType): string => TARGET_COLUMN[target];

export const targetExists = (input: { readonly target: TargetType; readonly id: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = ENTITY_TABLE[input.target];
    const rows = yield* sql<{ id: string }>`
      SELECT id FROM ${sql.literal(table)} WHERE id = ${input.id}`;
    return rows.length > 0;
  });

interface AssertionRow {
  readonly tag_id: string;
  readonly value_text: string | null;
  readonly value_num: number | null;
  readonly value_date: string | null;
  readonly source: TagSource;
}

const readAssertions = (target: TargetType, id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = sql.literal(assertionsTable(target));
    const column = sql.literal(targetColumn(target));
    const rows = yield* sql<AssertionRow>`
      SELECT tag_id, value_text, value_num, value_date, source FROM ${table}
      WHERE ${column} = ${id}`;
    return rows;
  });

const valueOf = (row: AssertionRow): string | number | null => {
  if (row.value_num !== null) return row.value_num;
  if (row.value_date !== null) return row.value_date;
  return row.value_text;
};

const viewsOf = (input: {
  readonly rows: ReadonlyArray<AssertionRow>;
  readonly tags: Map<string, Tag>;
  readonly via: { readonly type: TargetType; readonly id: string } | null;
}): ReadonlyArray<AssertionView> => {
  const views: AssertionView[] = [];
  for (const row of input.rows) {
    const tag = input.tags.get(row.tag_id);
    if (tag === undefined) continue;
    views.push({
      tag,
      value: valueOf(row),
      source: row.source,
      inherited: input.via !== null,
      via: input.via,
    });
  }
  return views;
};

const sourceRank = (view: AssertionView): number => {
  if (!view.inherited) return 0;
  return view.via?.type === "album" ? 1 : 2;
};

const applyPrecedence = (views: ReadonlyArray<AssertionView>): ReadonlyArray<AssertionView> => {
  const best = new Map<string, number>();
  for (const view of views) {
    if (!SCALAR_FACETS.has(view.tag.facet)) continue;
    const rank = sourceRank(view);
    const current = best.get(view.tag.facet);
    if (current === undefined || rank < current) best.set(view.tag.facet, rank);
  }
  return views.filter(
    (view) => !SCALAR_FACETS.has(view.tag.facet) || sourceRank(view) === best.get(view.tag.facet),
  );
};

export const effectiveAssertions = (target: TargetType, id: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const direct = yield* readAssertions(target, id);
    const collected: Array<{ rows: ReadonlyArray<AssertionRow>; via: AssertionView["via"] }> = [
      { rows: direct, via: null },
    ];

    if (target === "track") {
      const albumRows = yield* sql<{ album_id: string | null }>`
        SELECT album_id FROM tracks WHERE id = ${id}`;
      const albumId = albumRows[0]?.album_id;
      if (albumId !== null && albumId !== undefined) {
        collected.push({
          rows: yield* readAssertions("album", albumId),
          via: { type: "album", id: albumId },
        });
      }
      const artistRows = yield* sql<{ artist_id: string }>`
        SELECT artist_id FROM track_artists WHERE track_id = ${id}`;
      // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- inheritance order is part of the result
      for (const artist of artistRows) {
        collected.push({
          rows: yield* readAssertions("artist", artist.artist_id),
          via: { type: "artist", id: artist.artist_id },
        });
      }
    }

    if (target === "album") {
      const artistRows = yield* sql<{ artist_id: string }>`
        SELECT artist_id FROM album_artists WHERE album_id = ${id}`;
      // oxlint-disable-next-line effect-antislop/no-sequential-effect-yield-in-loop -- inheritance order is part of the result
      for (const artist of artistRows) {
        collected.push({
          rows: yield* readAssertions("artist", artist.artist_id),
          via: { type: "artist", id: artist.artist_id },
        });
      }
    }

    const tagIds = [...new Set(collected.flatMap((entry) => entry.rows.map((row) => row.tag_id)))];
    const tags = yield* loadTags(tagIds);
    const views = collected.flatMap((entry) => viewsOf({ rows: entry.rows, tags, via: entry.via }));
    return applyPrecedence(views);
  });

interface ValueColumns {
  readonly text: string | null;
  readonly num: number | null;
  readonly date: string | null;
}

const valueColumns = (tag: Tag, value: string | number | null): ValueColumns => {
  if (value === null) return { text: null, num: null, date: null };
  if (Predicate.isNumber(value)) return { text: null, num: value, date: null };
  if (tag.valueType === "date") return { text: null, num: null, date: value };
  return { text: value, num: null, date: null };
};

export const replaceManualAssertions = (input: {
  readonly target: TargetType;
  readonly id: string;
  readonly assertions: ReadonlyArray<{
    readonly tagId: string;
    readonly value: string | number | null;
  }>;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const table = sql.literal(assertionsTable(input.target));
    const column = sql.literal(targetColumn(input.target));
    const tags = yield* loadTags(input.assertions.map((assertion) => assertion.tagId));
    for (const assertion of input.assertions) {
      if (!tags.has(assertion.tagId)) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "unknown_tag",
            detail: `Tag ${assertion.tagId} does not exist`,
          }),
        );
      }
    }
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`DELETE FROM ${table} WHERE ${column} = ${input.id} AND source = 'manual'`;
        for (const assertion of input.assertions) {
          const tag = tags.get(assertion.tagId);
          if (tag === undefined) continue;
          const values = valueColumns(tag, assertion.value);
          const timestamp = nowIso();
          yield* sql`
            INSERT OR REPLACE INTO ${table}
              (${column}, tag_id, value_text, value_num, value_date, source, confidence, created_at, updated_at)
            VALUES (${input.id}, ${assertion.tagId}, ${values.text}, ${values.num}, ${values.date}, 'manual', 1, ${timestamp}, ${timestamp})`;
        }
      }),
    );
    return yield* effectiveAssertions(input.target, input.id);
  });

export const facetSummary = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const facets = yield* sql<{ id: string; key: string; value_type: string; multiple: number }>`
    SELECT id, key, value_type, multiple FROM facets ORDER BY key`;
  const tagRows = yield* sql<{
    facet_id: string;
    id: string;
    name: string;
    total: number;
  }>`
    WITH counts AS (
      SELECT tag_id, COUNT(*) AS total FROM (
        SELECT tag_id FROM track_tags
        UNION ALL
        SELECT tag_id FROM album_tags
        UNION ALL
        SELECT tag_id FROM artist_tags
      )
      GROUP BY tag_id
    )
    SELECT t.facet_id, t.id, t.name, COALESCE(c.total, 0) AS total
    FROM tags t
    LEFT JOIN counts c ON c.tag_id = t.id
    ORDER BY t.facet_id, t.name COLLATE NOCASE`;
  const byFacet = new Map<
    string,
    Array<{ readonly value: string; readonly count: number; readonly tagId: string }>
  >();
  const totalByFacet = new Map<string, number>();
  for (const row of tagRows) {
    const count = (totalByFacet.get(row.facet_id) ?? 0) + 1;
    totalByFacet.set(row.facet_id, count);
    let list = byFacet.get(row.facet_id);
    if (list === undefined) {
      list = [];
      byFacet.set(row.facet_id, list);
    }
    if (list.length < 200) {
      list.push({ value: row.name, count: row.total, tagId: row.id });
    }
  }
  return facets.map((facet) => ({
    name: facet.key,
    valueType: facet.value_type,
    multiValued: facet.multiple === 1,
    tagCount: totalByFacet.get(facet.id) ?? 0,
    values: byFacet.get(facet.id) ?? [],
  }));
});

export const bulkTag = (input: {
  readonly targets: ReadonlyArray<{ readonly type: TargetType; readonly id: string }>;
  readonly add: ReadonlyArray<string>;
  readonly remove: ReadonlyArray<string>;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const known = yield* loadTags(input.add);
    for (const tagId of input.add) {
      if (!known.has(tagId)) {
        return yield* Effect.fail(
          httpError({ status: 422, code: "unknown_tag", detail: `Tag ${tagId} does not exist` }),
        );
      }
    }
    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const target of input.targets) {
          const table = sql.literal(assertionsTable(target.type));
          const column = sql.literal(targetColumn(target.type));
          const timestamp = nowIso();
          for (const tagId of input.add) {
            yield* sql`
            INSERT OR IGNORE INTO ${table}
              (${column}, tag_id, source, confidence, created_at, updated_at)
            VALUES (${target.id}, ${tagId}, 'manual', 1, ${timestamp}, ${timestamp})`;
          }
          for (const tagId of input.remove) {
            yield* sql`DELETE FROM ${table} WHERE ${column} = ${target.id} AND tag_id = ${tagId}`;
          }
        }
      }),
    );
    return { updated: input.targets.length };
  });

interface BulkAssertionRow {
  readonly track_id: string;
  readonly tag_id: string;
  readonly value_text: string | null;
  readonly value_num: number | null;
  readonly value_date: string | null;
  readonly source: TagSource;
  readonly album_id?: string | null;
  readonly artist_id?: string | null;
}

const viewFrom = (input: {
  readonly row: BulkAssertionRow;
  readonly tags: Map<string, Tag>;
  readonly via: { readonly type: TargetType; readonly id: string } | null;
}): AssertionView | null => {
  const tag = input.tags.get(input.row.tag_id);
  if (tag === undefined) return null;
  return {
    tag,
    value: valueOf(input.row),
    source: input.row.source,
    inherited: input.via !== null,
    via: input.via,
  };
};

export const effectiveAssertionsForTracks = (trackIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const result = new Map<string, AssertionView[]>();
    if (trackIds.length === 0) return result;
    const sql = yield* SqlClient.SqlClient;
    const json = JSON.stringify(trackIds);

    const combined = yield* sql<
      BulkAssertionRow & {
        readonly origin: "track" | "album" | "artist";
        readonly via_id: string | null;
      }
    >`
      WITH ids(track_id) AS (SELECT value FROM json_each(${json}))
      SELECT tt.track_id, tt.tag_id, tt.value_text, tt.value_num, tt.value_date, tt.source,
             'track' AS origin, NULL AS via_id
      FROM ids JOIN track_tags tt ON tt.track_id = ids.track_id
      UNION ALL
      SELECT t.id AS track_id, at.tag_id, at.value_text, at.value_num, at.value_date, at.source,
             'album' AS origin, t.album_id AS via_id
      FROM ids JOIN tracks t ON t.id = ids.track_id JOIN album_tags at ON at.album_id = t.album_id
      UNION ALL
      SELECT ta.track_id, at2.tag_id, at2.value_text, at2.value_num, at2.value_date, at2.source,
             'artist' AS origin, at2.artist_id AS via_id
      FROM ids JOIN track_artists ta ON ta.track_id = ids.track_id JOIN artist_tags at2 ON at2.artist_id = ta.artist_id`;

    for (const trackId of trackIds) result.set(trackId, []);
    if (combined.length === 0) return result;

    const tagIds = [...new Set(combined.map((row) => row.tag_id))];
    const tags = yield* loadTags(tagIds);

    for (const row of combined) {
      const via = row.origin === "track" ? null : { type: row.origin, id: row.via_id ?? "" };
      const view = viewFrom({ row, tags, via });
      if (view !== null) result.get(row.track_id)?.push(view);
    }
    for (const [trackId, views] of result) {
      if (views.length > 1) result.set(trackId, [...applyPrecedence(views)]);
    }
    return result;
  });

export const effectiveVersionOf = (views: ReadonlyArray<AssertionView>): string | null => {
  const version = views.find((view) => view.tag.facet === "version");
  if (version === undefined) return null;
  return Predicate.isString(version.value) ? version.value : null;
};
