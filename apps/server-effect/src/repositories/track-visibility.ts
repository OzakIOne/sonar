export const trackShown = (track: string): string =>
  `(${track}.missing = 0 OR ${track}.path NOT LIKE 'sonar-peer://%')`;

export const albumShown = (album: string): string => `(
  EXISTS (SELECT 1 FROM tracks shown WHERE shown.album_id = ${album}.id AND ${trackShown("shown")})
  OR NOT EXISTS (SELECT 1 FROM tracks linked WHERE linked.album_id = ${album}.id)
)`;

export const artistShown = (artist: string): string => `(
  EXISTS (
    SELECT 1 FROM track_artists credit JOIN tracks shown ON shown.id = credit.track_id
    WHERE credit.artist_id = ${artist}.id AND ${trackShown("shown")}
  )
  OR EXISTS (
    SELECT 1 FROM album_artists credit JOIN albums listed ON listed.id = credit.album_id
    WHERE credit.artist_id = ${artist}.id AND ${albumShown("listed")}
  )
  OR NOT EXISTS (
    SELECT 1 FROM track_artists credit WHERE credit.artist_id = ${artist}.id
    UNION ALL SELECT 1 FROM album_artists credit WHERE credit.artist_id = ${artist}.id
  )
)`;
