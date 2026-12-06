import { randomBytes } from "node:crypto";
import { Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { uuidv7 } from "../ids.ts";
import { resolvePlaylist } from "./playlists.ts";

export type ShareTargetType = "track" | "album" | "playlist";

export interface ShareLinkDto {
  readonly id: string;
  readonly token: string;
  readonly targetType: ShareTargetType;
  readonly targetId: string;
  readonly path: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}

export interface PublicShareTrackDto {
  readonly title: string;
  readonly artists: string;
  readonly durationMs: number;
}

export interface PublicShareDto {
  readonly token: string;
  readonly targetType: ShareTargetType;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly tracks: ReadonlyArray<PublicShareTrackDto>;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}

interface ShareLinkRow {
  readonly id: string;
  readonly token: string;
  readonly created_by: string;
  readonly target_type: ShareTargetType;
  readonly target_id: string;
  readonly created_at: string;
  readonly expires_at: string | null;
}

const toDto = (row: ShareLinkRow): ShareLinkDto => ({
  id: row.id,
  token: row.token,
  targetType: row.target_type,
  targetId: row.target_id,
  path: `/share/${row.token}`,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
});

const targetExists = (input: {
  readonly targetType: ShareTargetType;
  readonly targetId: string;
  readonly userId: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    if (input.targetType === "track") {
      const rows = yield* sql<{ id: string }>`
        SELECT id FROM tracks WHERE id = ${input.targetId} AND missing = 0`;
      return rows.length > 0;
    }
    if (input.targetType === "album") {
      const rows = yield* sql<{ id: string }>`SELECT id FROM albums WHERE id = ${input.targetId}`;
      return rows.length > 0;
    }
    const rows = yield* sql<{ id: string }>`
      SELECT id FROM playlists WHERE id = ${input.targetId} AND owner_id = ${input.userId}`;
    return rows.length > 0;
  });

export const createShareLink = (input: {
  readonly userId: string;
  readonly targetType: ShareTargetType;
  readonly targetId: string;
  readonly expiresInDays?: number | null;
}) =>
  Effect.gen(function* () {
    const exists = yield* targetExists(input);
    if (!exists) return null;
    const sql = yield* SqlClient.SqlClient;
    const id = uuidv7();
    const token = randomBytes(18).toString("base64url");
    const createdAt = new Date().toISOString();
    const expiresAt =
      input.expiresInDays !== undefined && input.expiresInDays !== null
        ? new Date(Date.now() + input.expiresInDays * 86_400_000).toISOString()
        : null;
    yield* sql`
      INSERT INTO share_links (id, token, created_by, target_type, target_id, created_at, expires_at)
      VALUES (${id}, ${token}, ${input.userId}, ${input.targetType}, ${input.targetId}, ${createdAt}, ${expiresAt})`;
    const dto: ShareLinkDto = {
      id,
      token,
      targetType: input.targetType,
      targetId: input.targetId,
      path: `/share/${token}`,
      createdAt,
      expiresAt,
    };
    return dto;
  }).pipe(Effect.withSpan("shares.create"));

export const listShareLinks = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<ShareLinkRow>`
      SELECT id, token, created_by, target_type, target_id, created_at, expires_at
      FROM share_links
      WHERE created_by = ${userId}
      ORDER BY created_at DESC`;
    return rows.map(toDto);
  }).pipe(Effect.withSpan("shares.list"));

export interface SubsonicShareRow {
  readonly id: string;
  readonly token: string;
  readonly targetType: ShareTargetType;
  readonly targetId: string;
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly description: string | null;
}

interface ShareLinkWithDescriptionRow extends ShareLinkRow {
  readonly description: string | null;
}

const toSubsonicShareRow = (row: ShareLinkWithDescriptionRow): SubsonicShareRow => ({
  id: row.id,
  token: row.token,
  targetType: row.target_type,
  targetId: row.target_id,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  description: row.description,
});

export const createShareLinkWithDescription = (input: {
  readonly userId: string;
  readonly targetType: ShareTargetType;
  readonly targetId: string;
  readonly expiresAt: string | null;
  readonly description: string | null;
}) =>
  Effect.gen(function* () {
    const exists = yield* targetExists(input);
    if (!exists) return null;
    const sql = yield* SqlClient.SqlClient;
    const id = uuidv7();
    const token = randomBytes(18).toString("base64url");
    const createdAt = new Date().toISOString();
    yield* sql`
      INSERT INTO share_links (id, token, created_by, target_type, target_id, created_at, expires_at, description)
      VALUES (${id}, ${token}, ${input.userId}, ${input.targetType}, ${input.targetId}, ${createdAt}, ${input.expiresAt}, ${input.description})`;
    const row: SubsonicShareRow = {
      id,
      token,
      targetType: input.targetType,
      targetId: input.targetId,
      createdAt,
      expiresAt: input.expiresAt,
      description: input.description,
    };
    return row;
  }).pipe(Effect.withSpan("shares.createWithDescription"));

export const listShareLinksWithDescription = (userId: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<ShareLinkWithDescriptionRow>`
      SELECT id, token, created_by, target_type, target_id, created_at, expires_at, description
      FROM share_links
      WHERE created_by = ${userId}
      ORDER BY created_at DESC`;
    return rows.map(toSubsonicShareRow);
  }).pipe(Effect.withSpan("shares.listWithDescription"));

export const updateShareLink = (input: {
  readonly userId: string;
  readonly shareId: string;
  readonly description: string | null | undefined;
  readonly expiresAt: string | null | undefined;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const existing = yield* sql<ShareLinkWithDescriptionRow>`
      SELECT id, token, created_by, target_type, target_id, created_at, expires_at, description
      FROM share_links WHERE id = ${input.shareId} AND created_by = ${input.userId}`;
    const current = existing[0];
    if (current === undefined) return false;
    const nextDescription =
      input.description === undefined ? current.description : input.description;
    const nextExpiresAt = input.expiresAt === undefined ? current.expires_at : input.expiresAt;
    yield* sql`
      UPDATE share_links
      SET description = ${nextDescription}, expires_at = ${nextExpiresAt}
      WHERE id = ${input.shareId} AND created_by = ${input.userId}`;
    return true;
  }).pipe(Effect.withSpan("shares.update"));

export const deleteShareLink = (input: { readonly userId: string; readonly shareId: string }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const existing = yield* sql<{ id: string }>`
      SELECT id FROM share_links WHERE id = ${input.shareId} AND created_by = ${input.userId}`;
    if (existing.length === 0) return false;
    yield* sql`DELETE FROM share_links WHERE id = ${input.shareId} AND created_by = ${input.userId}`;
    return true;
  }).pipe(Effect.withSpan("shares.delete"));

const artistsOfTracks = (trackIds: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (trackIds.length === 0) return new Map<string, string>();
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ track_id: string; name: string }>`
      SELECT ta.track_id, a.name
      FROM track_artists ta
      JOIN artists a ON a.id = ta.artist_id
      WHERE ta.track_id IN (SELECT value FROM json_each(${JSON.stringify(trackIds)}))
      ORDER BY ta.position ASC`;
    const grouped = new Map<string, Array<string>>();
    for (const row of rows) {
      const list = grouped.get(row.track_id) ?? [];
      list.push(row.name);
      grouped.set(row.track_id, list);
    }
    return new Map([...grouped.entries()].map(([trackId, names]) => [trackId, names.join(" · ")]));
  });

export const resolvePublicShare = (token: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const links = yield* sql<ShareLinkRow>`
      SELECT id, token, created_by, target_type, target_id, created_at, expires_at
      FROM share_links
      WHERE token = ${token}`;
    const link = links[0];
    if (link === undefined) return null;
    if (link.expires_at !== null && Date.parse(link.expires_at) <= Date.now()) return null;

    if (link.target_type === "track") {
      const tracks = yield* sql<{
        id: string;
        title: string;
        duration_ms: number;
        album_title: string;
      }>`
        SELECT t.id, t.title, t.duration_ms, COALESCE(al.title, '') AS album_title
        FROM tracks t
        LEFT JOIN albums al ON al.id = t.album_id
        WHERE t.id = ${link.target_id} AND t.missing = 0`;
      const track = tracks[0];
      if (track === undefined) return null;
      const artistMap = yield* artistsOfTracks([track.id]);
      const artists = artistMap.get(track.id) ?? "";
      const subtitle =
        artists.length > 0 && track.album_title.length > 0
          ? `${artists} · ${track.album_title}`
          : artists || track.album_title;
      const result: PublicShareDto = {
        token: link.token,
        targetType: "track",
        title: track.title,
        subtitle,
        description: subtitle.length > 0 ? `${track.title} — ${subtitle}` : track.title,
        tracks: [{ title: track.title, artists, durationMs: track.duration_ms }],
        createdAt: link.created_at,
        expiresAt: link.expires_at,
      };
      return result;
    }

    if (link.target_type === "album") {
      const albums = yield* sql<{ id: string; title: string; year: number | null }>`
        SELECT id, title, year FROM albums WHERE id = ${link.target_id}`;
      const album = albums[0];
      if (album === undefined) return null;
      const albumArtists = yield* sql<{ name: string }>`
        SELECT a.name FROM album_artists aa
        JOIN artists a ON a.id = aa.artist_id
        WHERE aa.album_id = ${album.id}
        ORDER BY aa.position ASC`;
      const albumTracks = yield* sql<{ id: string; title: string; duration_ms: number }>`
        SELECT id, title, duration_ms FROM tracks
        WHERE album_id = ${album.id} AND missing = 0
        ORDER BY COALESCE(disc_no, 1) ASC, COALESCE(track_no, 0) ASC, title COLLATE NOCASE ASC`;
      const artistMap = yield* artistsOfTracks(albumTracks.map((row) => row.id));
      const artistNames = albumArtists.map((row) => row.name).join(" · ");
      const yearPart = album.year === null ? "" : String(album.year);
      const subtitle = [artistNames, yearPart].filter((part) => part.length > 0).join(" · ");
      const result: PublicShareDto = {
        token: link.token,
        targetType: "album",
        title: album.title,
        subtitle,
        description: `${album.title}${subtitle.length > 0 ? ` — ${subtitle}` : ""} (${albumTracks.length} pistes)`,
        tracks: albumTracks.map((row) => ({
          title: row.title,
          artists: artistMap.get(row.id) ?? artistNames,
          durationMs: row.duration_ms,
        })),
        createdAt: link.created_at,
        expiresAt: link.expires_at,
      };
      return result;
    }

    const playlists = yield* sql<{ id: string; name: string; description: string | null }>`
      SELECT id, name, description FROM playlists WHERE id = ${link.target_id}`;
    const playlist = playlists[0];
    if (playlist === undefined) return null;
    const resolved = yield* resolvePlaylist(link.created_by, playlist.id).pipe(
      Effect.catch(() => Effect.succeed(Option.none())),
    );
    const items = Option.isSome(resolved) ? resolved.value.items : [];
    const subtitle = playlist.description ?? `${items.length} pistes`;
    const result: PublicShareDto = {
      token: link.token,
      targetType: "playlist",
      title: playlist.name,
      subtitle,
      description: `${playlist.name} — ${items.length} pistes sur Sonar`,
      tracks: items.map((entry) => ({
        title: entry.track.title,
        artists: entry.track.artists.map((artist) => artist.name).join(" · "),
        durationMs: entry.track.durationMs,
      })),
      createdAt: link.created_at,
      expiresAt: link.expires_at,
    };
    return result;
  }).pipe(Effect.withSpan("shares.resolvePublic"));

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const formatDuration = (durationMs: number): string => {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

const ogTypeOf = (targetType: ShareTargetType): string =>
  targetType === "track" ? "music.song" : targetType === "album" ? "music.album" : "music.playlist";

const typeBadgeOf = (targetType: ShareTargetType): string =>
  targetType === "track" ? "Piste" : targetType === "album" ? "Album" : "Playlist";

export const renderPublicShareHtml = (share: PublicShareDto, canonicalUrl: string): string => {
  const title = escapeHtml(share.title);
  const subtitle = escapeHtml(share.subtitle);
  const description = escapeHtml(share.description);
  const url = escapeHtml(canonicalUrl);
  const ogType = ogTypeOf(share.targetType);
  const badge = typeBadgeOf(share.targetType);
  const rows = share.tracks
    .map(
      (track, index) =>
        `<li><span class="idx">${index + 1}</span><span class="meta"><strong>${escapeHtml(track.title)}</strong>${track.artists.length > 0 ? `<small>${escapeHtml(track.artists)}</small>` : ""}</span><span class="dur">${formatDuration(track.durationMs)}</span></li>`,
    )
    .join("");
  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — Sonar</title>
  <meta name="description" content="${description}" />
  <meta property="og:site_name" content="Sonar" />
  <meta property="og:type" content="${ogType}" />
  <meta property="og:title" content="${title}" />
  <meta property="og:description" content="${description}" />
  <meta property="og:url" content="${url}" />
  <meta name="twitter:card" content="summary" />
  <meta name="twitter:title" content="${title}" />
  <meta name="twitter:description" content="${description}" />
  <style>
    :root { color-scheme: dark light; font-family: system-ui, -apple-system, sans-serif; }
    body { margin: 0; padding: 2rem 1rem; background: #101216; color: #f3f5f8; }
    main { max-width: 42rem; margin: 0 auto; background: #181c23; border: 1px solid #2b313d; border-radius: 14px; padding: 1.5rem; }
    .badge { display: inline-block; font-size: .75rem; letter-spacing: .06em; text-transform: uppercase; color: #93c5fd; margin-bottom: .5rem; }
    h1 { margin: 0 0 .35rem; font-size: 1.75rem; }
    .sub { margin: 0 0 1.25rem; color: #a7b0be; }
    ol { list-style: none; margin: 0; padding: 0; border-top: 1px solid #2b313d; }
    li { display: grid; grid-template-columns: 2rem minmax(0, 1fr) auto; gap: .75rem; align-items: center; padding: .65rem 0; border-bottom: 1px solid #232833; }
    .idx, .dur { color: #8c96a6; font-variant-numeric: tabular-nums; font-size: .9rem; }
    .meta { display: grid; gap: .15rem; min-width: 0; }
    .meta small { color: #a7b0be; }
    footer { margin-top: 1.25rem; font-size: .85rem; color: #8c96a6; }
  </style>
</head>
<body>
  <main>
    <span class="badge">${badge}</span>
    <h1>${title}</h1>
    ${subtitle.length > 0 ? `<p class="sub">${subtitle}</p>` : ""}
    <ol>${rows}</ol>
    <footer>Partagé via Sonar</footer>
  </main>
</body>
</html>`;
};
