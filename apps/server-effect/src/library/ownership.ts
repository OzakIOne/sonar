import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { listAlbums, listTracks } from "./read.ts";
import { listArtists } from "./read-artists.ts";
import { foldText } from "./search.ts";

const CANDIDATES = 20;

const sameText = (input: { readonly left: string; readonly right: string }): boolean =>
  foldText(input.left) === foldText(input.right);

const sharesArtist = (input: {
  readonly local: ReadonlyArray<{ readonly name: string }>;
  readonly remote: ReadonlyArray<string>;
}): boolean =>
  input.local.some((artist) =>
    input.remote.some((name) => sameText({ left: artist.name, right: name })),
  );

const tracksByIsrc = (isrcs: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    if (isrcs.length === 0) return new Map<string, string>();
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ readonly id: string; readonly isrc: string }>`
      SELECT id, isrc FROM tracks WHERE missing = 0 AND isrc IN ${sql.in(isrcs)}`;
    return new Map(rows.map((row) => [row.isrc.toUpperCase(), row.id]));
  });

export const ownedTrackIds = Effect.fn("Library.ownedTrackIds")(function* (input: {
  readonly tracks: ReadonlyArray<{
    readonly title: string;
    readonly artists: ReadonlyArray<string>;
    readonly isrc: string | null;
  }>;
  readonly userId: string;
}) {
  const isrcs = input.tracks.flatMap((track) =>
    track.isrc === null ? [] : [track.isrc.toUpperCase()],
  );
  const byIsrc = yield* tracksByIsrc(isrcs);
  return yield* Effect.forEach(input.tracks, (track) =>
    Effect.gen(function* () {
      const fromIsrc = track.isrc === null ? undefined : byIsrc.get(track.isrc.toUpperCase());
      if (fromIsrc !== undefined) return fromIsrc;
      const candidates = yield* listTracks({
        q: [track.title, track.artists[0] ?? ""].join(" "),
        albumId: undefined,
        artistId: undefined,
        tagId: undefined,
        sort: undefined,
        limit: CANDIDATES,
        offset: 0,
        userId: input.userId,
        rank: true,
      });
      const match = candidates.items.find(
        (candidate) =>
          sameText({ left: candidate.title, right: track.title }) &&
          sharesArtist({ local: candidate.artists, remote: track.artists.slice(0, 1) }),
      );
      return match?.id ?? null;
    }),
  );
});

export const ownedAlbumIds = Effect.fn("Library.ownedAlbumIds")(function* (
  albums: ReadonlyArray<{ readonly title: string; readonly artists: ReadonlyArray<string> }>,
) {
  return yield* Effect.forEach(albums, (album) =>
    Effect.gen(function* () {
      const candidates = yield* listAlbums({
        q: [album.title, album.artists[0] ?? ""].join(" "),
        artistId: undefined,
        year: undefined,
        releaseType: undefined,
        sort: undefined,
        limit: CANDIDATES,
        offset: 0,
        rank: true,
      });
      const match = candidates.items.find(
        (candidate) =>
          sameText({ left: candidate.title, right: album.title }) &&
          sharesArtist({ local: candidate.artists, remote: album.artists }),
      );
      return match?.id ?? null;
    }),
  );
});

export const ownedArtistIds = Effect.fn("Library.ownedArtistIds")(function* (
  artists: ReadonlyArray<{ readonly name: string }>,
) {
  return yield* Effect.forEach(artists, (artist) =>
    Effect.gen(function* () {
      const candidates = yield* listArtists({
        q: artist.name,
        sort: undefined,
        limit: CANDIDATES,
        offset: 0,
        rank: true,
      });
      const match = candidates.items.find((candidate) =>
        sameText({ left: candidate.name, right: artist.name }),
      );
      return match?.id ?? null;
    }),
  );
});
