export const withTieBreak = (clause: string, uniqueColumn: string): string =>
  `${clause}, ${uniqueColumn} ASC`;

export const primaryArtistName = (trackAlias: string): string =>
  `COALESCE(
    (SELECT a.name FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
      WHERE ta.track_id = ${trackAlias}.id AND ta.role = 'primary' ORDER BY ta.position LIMIT 1),
    (SELECT a.name FROM track_artists ta JOIN artists a ON a.id = ta.artist_id
      WHERE ta.track_id = ${trackAlias}.id ORDER BY ta.position LIMIT 1)
  )`;
