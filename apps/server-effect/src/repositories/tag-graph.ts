import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export interface TagGraphNode {
  readonly id: string;
  readonly facet: string;
  readonly slug: string;
  readonly name: string;
  readonly color: string | null;
  readonly hidden: boolean;
  readonly trackCount: number;
}

export interface TagParentEdge {
  readonly childId: string;
  readonly parentId: string;
}

export interface TagCooccurrenceEdge {
  readonly sourceId: string;
  readonly targetId: string;
  readonly weight: number;
}

export interface TagGraph {
  readonly nodes: ReadonlyArray<TagGraphNode>;
  readonly parentEdges: ReadonlyArray<TagParentEdge>;
  readonly cooccurrenceEdges: ReadonlyArray<TagCooccurrenceEdge>;
}

const MAX_COOCCURRENCE_EDGES = 500;

interface NodeRow {
  readonly id: string;
  readonly facet: string;
  readonly slug: string;
  readonly name: string;
  readonly color: string | null;
  readonly hidden: number;
  readonly track_count: number;
}

interface ParentRow {
  readonly child_id: string;
  readonly parent_id: string;
}

interface CooccurrenceRow {
  readonly source_id: string;
  readonly target_id: string;
  readonly weight: number;
}

const EFFECTIVE_TRACK_TAGS_CTE = `
  visible_tracks AS (
    SELECT t.id, t.album_id FROM tracks t WHERE t.missing = 0
  ),
  raw_assertions AS (
    SELECT tt.track_id, tt.tag_id, 0 AS source_rank
    FROM track_tags tt
    JOIN visible_tracks vt ON vt.id = tt.track_id
    UNION ALL
    SELECT vt.id AS track_id, at.tag_id, 1 AS source_rank
    FROM visible_tracks vt
    JOIN album_tags at ON at.album_id = vt.album_id
    UNION ALL
    SELECT vt.id AS track_id, art.tag_id, 2 AS source_rank
    FROM visible_tracks vt
    JOIN track_artists ta ON ta.track_id = vt.id
    JOIN artist_tags art ON art.artist_id = ta.artist_id
  ),
  ranked_assertions AS (
    SELECT ra.track_id, ra.tag_id, ra.source_rank, f.multiple,
           MIN(ra.source_rank) OVER (PARTITION BY ra.track_id, t.facet_id) AS best_rank
    FROM raw_assertions ra
    JOIN tags t ON t.id = ra.tag_id
    JOIN facets f ON f.id = t.facet_id
  ),
  effective_track_tags AS (
    SELECT DISTINCT track_id, tag_id
    FROM ranked_assertions
    WHERE multiple = 1 OR source_rank = best_rank
  )
`;

export const getTagGraph = Effect.fn("TagGraph.get")(function* (input: {
  readonly minCooccurrence: number;
  readonly includeHidden: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  const shownFlag = input.includeHidden ? 1 : 0;
  const cte = sql.literal(EFFECTIVE_TRACK_TAGS_CTE);

  const nodeRows = yield* sql<NodeRow>`
    WITH ${cte},
    counts AS (
      SELECT tag_id, COUNT(*) AS track_count
      FROM effective_track_tags
      GROUP BY tag_id
    )
    SELECT t.id, f.key AS facet, t.slug, t.name, t.color, t.hidden,
           COALESCE(c.track_count, 0) AS track_count
    FROM tags t
    JOIN facets f ON f.id = t.facet_id
    LEFT JOIN counts c ON c.tag_id = t.id
    WHERE (${shownFlag} = 1 OR t.hidden = 0)
    ORDER BY track_count DESC, f.key ASC, t.name COLLATE NOCASE ASC`;

  const parentRows = yield* sql<ParentRow>`
    SELECT tp.child_id, tp.parent_id
    FROM tag_parents tp
    JOIN tags child ON child.id = tp.child_id
    JOIN tags parent ON parent.id = tp.parent_id
    WHERE (${shownFlag} = 1 OR (child.hidden = 0 AND parent.hidden = 0))
    ORDER BY tp.child_id ASC, tp.parent_id ASC`;

  const cooccurrenceRows = yield* sql<CooccurrenceRow>`
    WITH ${cte},
    filtered_track_tags AS (
      SELECT ett.track_id, ett.tag_id
      FROM effective_track_tags ett
      JOIN tags tg ON tg.id = ett.tag_id
      WHERE (${shownFlag} = 1 OR tg.hidden = 0)
    )
    SELECT a.tag_id AS source_id, b.tag_id AS target_id, COUNT(*) AS weight
    FROM filtered_track_tags a
    JOIN filtered_track_tags b
      ON a.track_id = b.track_id AND a.tag_id < b.tag_id
    GROUP BY a.tag_id, b.tag_id
    HAVING COUNT(*) >= ${input.minCooccurrence}
    ORDER BY weight DESC, a.tag_id ASC, b.tag_id ASC
    LIMIT ${MAX_COOCCURRENCE_EDGES}`;

  const result: TagGraph = {
    nodes: nodeRows.map((row) => ({
      id: row.id,
      facet: row.facet,
      slug: row.slug,
      name: row.name,
      color: row.color,
      hidden: row.hidden === 1,
      trackCount: row.track_count,
    })),
    parentEdges: parentRows.map((row) => ({
      childId: row.child_id,
      parentId: row.parent_id,
    })),
    cooccurrenceEdges: cooccurrenceRows.map((row) => ({
      sourceId: row.source_id,
      targetId: row.target_id,
      weight: row.weight,
    })),
  };

  return result;
});
