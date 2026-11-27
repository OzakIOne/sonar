import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { nowIso } from "../ids.ts";

export interface LibraryExport {
  readonly version: 1;
  readonly exportedAt: string;
  readonly facets: ReadonlyArray<{
    key: string;
    name: string;
    valueType: string;
    multiValued: boolean;
  }>;
  readonly tags: ReadonlyArray<{
    facet: string;
    slug: string;
    name: string;
    color: string | null;
    hidden: boolean;
    aliases: ReadonlyArray<string>;
    parents: ReadonlyArray<{ facet: string; slug: string }>;
  }>;
  readonly tracks: ReadonlyArray<{
    title: string;
    artists: ReadonlyArray<string>;
    album: string | null;
    isrc: string | null;
    mbid: string | null;
    format: string;
    path: string;
  }>;
  readonly assertions: ReadonlyArray<{
    target: {
      type: "track" | "album" | "artist";
      key: { title: string; artist?: string; isrc?: string | null };
    };
    tag: { facet: string; slug: string };
    value: string | number | null;
    source: string;
    confidence: number;
  }>;
  readonly playlists: ReadonlyArray<{
    owner: string;
    name: string;
    description: string | null;
    mode: string;
    rule: string | null;
    sortHint: string;
    items: ReadonlyArray<{
      track: { title: string; artist: string };
      position: number;
      origin: string;
    }>;
  }>;
  readonly views: ReadonlyArray<{
    owner: string;
    name: string;
    query: string;
    sort: string | null;
  }>;
}

export const exportLibrary = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const facetRows = yield* sql<{
      key: string;
      name: string;
      value_type: string;
      multiple: number;
    }>`
      SELECT key, name, value_type, multiple FROM facets ORDER BY key`;
    const tagRows = yield* sql<{
      facet: string;
      slug: string;
      name: string;
      color: string | null;
      hidden: number;
    }>`
      SELECT f.key AS facet, t.slug, t.name, t.color, t.hidden
      FROM tags t JOIN facets f ON f.id = t.facet_id ORDER BY f.key, t.slug`;
    const aliasRows = yield* sql<{ facet: string; slug: string; alias: string }>`
      SELECT f.key AS facet, t.slug, a.alias
      FROM tag_aliases a JOIN tags t ON t.id = a.tag_id JOIN facets f ON f.id = t.facet_id
      ORDER BY a.alias`;
    const parentRows = yield* sql<{
      facet: string;
      slug: string;
      parent_facet: string;
      parent_slug: string;
    }>`
      SELECT f.key AS facet, child.slug, pf.key AS parent_facet, parent.slug AS parent_slug
      FROM tag_parents p
      JOIN tags child ON child.id = p.child_id
      JOIN facets f ON f.id = child.facet_id
      JOIN tags parent ON parent.id = p.parent_id
      JOIN facets pf ON pf.id = parent.facet_id`;

    const trackRows = yield* sql<{
      id: string;
      title: string;
      album_title: string | null;
      album_artist: string | null;
      isrc: string | null;
      mbid: string | null;
      format: string;
      path: string;
    }>`
      SELECT t.id, t.title, al.title AS album_title, t.isrc, t.mbid, t.format, t.path,
        (SELECT MIN(a.name) FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
         WHERE ta.track_id = t.id) AS album_artist
      FROM tracks t LEFT JOIN albums al ON al.id = t.album_id
      ORDER BY t.added_at, t.id`;
    const trackArtistRows = yield* sql<{ track_id: string; name: string }>`
      SELECT ta.track_id, a.name FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
      ORDER BY ta.position`;
    const artistsByTrack = new Map<string, string[]>();
    for (const row of trackArtistRows) {
      const list = artistsByTrack.get(row.track_id) ?? [];
      list.push(row.name);
      artistsByTrack.set(row.track_id, list);
    }

    const trackAssertions = yield* sql<{
      title: string;
      isrc: string | null;
      facet: string;
      slug: string;
      value_text: string | null;
      value_num: number | null;
      value_date: string | null;
      source: string;
      confidence: number;
    }>`
      SELECT t.title, t.isrc, f.key AS facet, g.slug, tt.value_text, tt.value_num, tt.value_date,
             tt.source, tt.confidence
      FROM track_tags tt JOIN tracks t ON t.id = tt.track_id
      JOIN tags g ON g.id = tt.tag_id JOIN facets f ON f.id = g.facet_id
      ORDER BY t.title, f.key, g.slug`;
    const albumAssertions = yield* sql<{
      title: string;
      artist: string | null;
      facet: string;
      slug: string;
      value_text: string | null;
      value_num: number | null;
      value_date: string | null;
      source: string;
      confidence: number;
    }>`
      SELECT al.title, (SELECT MIN(a.name) FROM album_artists aa JOIN artists a ON a.id = aa.artist_id
                        WHERE aa.album_id = al.id) AS artist,
             f.key AS facet, g.slug, at.value_text, at.value_num, at.value_date, at.source, at.confidence
      FROM album_tags at JOIN albums al ON al.id = at.album_id
      JOIN tags g ON g.id = at.tag_id JOIN facets f ON f.id = g.facet_id
      ORDER BY al.title, f.key, g.slug`;
    const artistAssertions = yield* sql<{
      name: string;
      facet: string;
      slug: string;
      value_text: string | null;
      value_num: number | null;
      value_date: string | null;
      source: string;
      confidence: number;
    }>`
      SELECT a.name, f.key AS facet, g.slug, at.value_text, at.value_num, at.value_date, at.source, at.confidence
      FROM artist_tags at JOIN artists a ON a.id = at.artist_id
      JOIN tags g ON g.id = at.tag_id JOIN facets f ON f.id = g.facet_id
      ORDER BY a.name, f.key, g.slug`;

    const playlistRows = yield* sql<{
      id: string;
      owner: string;
      name: string;
      description: string | null;
      mode: string;
      rule: string | null;
      sort_hint: string;
    }>`
      SELECT p.id, u.username AS owner, p.name, p.description, p.mode, p.rule, p.sort_hint
      FROM playlists p JOIN users u ON u.id = p.owner_id ORDER BY u.username, p.name`;
    const playlistItemRows = yield* sql<{
      playlist_id: string;
      title: string;
      artist: string | null;
      position: number;
      origin: string;
    }>`
      SELECT pi.playlist_id, t.title,
        (SELECT MIN(a.name) FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
         WHERE ta.track_id = t.id) AS artist,
        pi.position, pi.origin
      FROM playlist_items pi JOIN tracks t ON t.id = pi.track_id
      ORDER BY pi.playlist_id, pi.position`;
    const viewRows = yield* sql<{
      owner: string;
      name: string;
      query: string;
      sort: string | null;
    }>`
      SELECT u.username AS owner, v.name, v.query, v.sort
      FROM saved_views v JOIN users u ON u.id = v.owner_id ORDER BY u.username, v.name`;

    const valueOf = (row: {
      readonly value_text: string | null;
      readonly value_num: number | null;
      readonly value_date: string | null;
    }): string | number | null => row.value_num ?? row.value_date ?? row.value_text;

    return {
      version: 1,
      exportedAt: nowIso(),
      facets: facetRows.map((row) => ({
        key: row.key,
        name: row.name,
        valueType: row.value_type,
        multiValued: row.multiple === 1,
      })),
      tags: tagRows.map((row) => ({
        facet: row.facet,
        slug: row.slug,
        name: row.name,
        color: row.color,
        hidden: row.hidden === 1,
        aliases: aliasRows
          .filter((alias) => alias.facet === row.facet && alias.slug === row.slug)
          .map((alias) => alias.alias),
        parents: parentRows
          .filter((parent) => parent.facet === row.facet && parent.slug === row.slug)
          .map((parent) => ({ facet: parent.parent_facet, slug: parent.parent_slug })),
      })),
      tracks: trackRows.map((row) => ({
        title: row.title,
        artists: artistsByTrack.get(row.id) ?? [],
        album: row.album_title,
        isrc: row.isrc,
        mbid: row.mbid,
        format: row.format,
        path: row.path,
      })),
      assertions: [
        ...trackAssertions.map((row) => ({
          target: { type: "track" as const, key: { title: row.title, isrc: row.isrc } },
          tag: { facet: row.facet, slug: row.slug },
          value: valueOf(row),
          source: row.source,
          confidence: row.confidence,
        })),
        ...albumAssertions.map((row) => ({
          target: {
            type: "album" as const,
            key: { title: row.title, ...(row.artist === null ? {} : { artist: row.artist }) },
          },
          tag: { facet: row.facet, slug: row.slug },
          value: valueOf(row),
          source: row.source,
          confidence: row.confidence,
        })),
        ...artistAssertions.map((row) => ({
          target: { type: "artist" as const, key: { title: row.name } },
          tag: { facet: row.facet, slug: row.slug },
          value: valueOf(row),
          source: row.source,
          confidence: row.confidence,
        })),
      ],
      playlists: playlistRows.map((row) => ({
        owner: row.owner,
        name: row.name,
        description: row.description,
        mode: row.mode,
        rule: row.rule,
        sortHint: row.sort_hint,
        items: playlistItemRows
          .filter((item) => item.playlist_id === row.id)
          .map((item) => ({
            track: { title: item.title, artist: item.artist ?? "Unknown Artist" },
            position: item.position,
            origin: item.origin,
          })),
      })),
      views: viewRows.map((row) => ({
        owner: row.owner,
        name: row.name,
        query: row.query,
        sort: row.sort,
      })),
    } satisfies LibraryExport;
  });
