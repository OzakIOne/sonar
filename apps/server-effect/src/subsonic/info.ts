import { Effect, Option } from "effect";
import { getArtist } from "../library/read-artists.ts";
import { listSimilarTracks } from "../library/similar.ts";
import * as state from "../repositories/subsonic-state.ts";
import * as repository from "../repositories/subsonic.ts";
import { loadChildren } from "./browse.ts";
import { toArtist, toArtistId3 } from "./mapping.ts";
import {
  countParam,
  notFound,
  requiredParam,
  subsonicError,
  SubsonicErrorCode,
  type SubsonicParams,
} from "./model.ts";

const loadArtistInfo = (input: { readonly params: SubsonicParams; readonly userId: string }) =>
  Effect.gen(function* () {
    const id = yield* requiredParam(input.params, "id");
    const artist = yield* getArtist(id);
    const count = yield* countParam(input.params, { name: "count", fallback: 20 });
    const similarIds = yield* repository.similarArtistIds({ artistId: id, count });
    const similar = yield* Effect.forEach(similarIds, (artistId) => getArtist(artistId));
    const annotations = yield* state.artistAnnotations({
      userId: input.userId,
      artistIds: similarIds,
    });
    return { artist, similar, annotations };
  });

export const getArtistInfo = Effect.fn("Subsonic.getArtistInfo")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const loaded = yield* loadArtistInfo(input);
  return {
    artistInfo: {
      musicBrainzId: loaded.artist.mbid ?? undefined,
      similarArtist: loaded.similar.map((artist) =>
        toArtist(artist, loaded.annotations.get(artist.id)),
      ),
    },
  };
});

export const getArtistInfo2 = Effect.fn("Subsonic.getArtistInfo2")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const loaded = yield* loadArtistInfo(input);
  return {
    artistInfo2: {
      musicBrainzId: loaded.artist.mbid ?? undefined,
      similarArtist: loaded.similar.map((artist) =>
        toArtistId3(artist, loaded.annotations.get(artist.id)),
      ),
    },
  };
});

export const getAlbumInfo = Effect.fn("Subsonic.getAlbumInfo")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const id = yield* requiredParam(input.params, "id");
  const direct = yield* repository.albumsByIds({ ids: [id], userId: input.userId });
  if (direct[0] !== undefined) {
    return { albumInfo: { musicBrainzId: direct[0].mbid ?? undefined } };
  }
  const albumId = yield* repository.albumIdOfTrack(id);
  if (Option.isNone(albumId)) return yield* notFound("Album");
  const resolved = yield* repository.albumsByIds({ ids: [albumId.value], userId: input.userId });
  if (resolved[0] === undefined) return yield* notFound("Album");
  return { albumInfo: { musicBrainzId: resolved[0].mbid ?? undefined } };
});

export const getAlbumInfo2 = Effect.fn("Subsonic.getAlbumInfo2")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const id = yield* requiredParam(input.params, "id");
  const albums = yield* repository.albumsByIds({ ids: [id], userId: input.userId });
  if (albums[0] === undefined) return yield* notFound("Album");
  return { albumInfo: { musicBrainzId: albums[0].mbid ?? undefined } };
});

const resolveSimilarSeed = (input: {
  readonly id: string;
  readonly userId: string;
  readonly allowAlbum: boolean;
}) =>
  Effect.gen(function* () {
    const existingTracks = yield* repository.existingTrackIds([input.id]);
    if (existingTracks.has(input.id)) return Option.some(input.id);
    if (input.allowAlbum) {
      const existingAlbums = yield* state.existingAlbumIds([input.id]);
      if (existingAlbums.has(input.id)) return yield* repository.firstTrackIdForAlbum(input.id);
    }
    const existingArtists = yield* state.existingArtistIds([input.id]);
    if (existingArtists.has(input.id)) {
      return yield* repository.seedTrackIdForArtist({ artistId: input.id, userId: input.userId });
    }
    return yield* notFound("Item");
  });

const loadSimilar = (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
  readonly allowAlbum: boolean;
}) =>
  Effect.gen(function* () {
    const id = yield* requiredParam(input.params, "id");
    const count = yield* countParam(input.params, { name: "count", fallback: 50 });
    const seed = yield* resolveSimilarSeed({
      id,
      userId: input.userId,
      allowAlbum: input.allowAlbum,
    });
    if (Option.isNone(seed) || count === 0) return [];
    const similar = yield* listSimilarTracks({
      trackId: seed.value,
      userId: input.userId,
      limit: count,
    });
    if (similar === null) return [];
    return yield* loadChildren({
      trackIds: similar.items.map((track) => track.id),
      userId: input.userId,
    });
  });

export const getSimilarSongs = Effect.fn("Subsonic.getSimilarSongs")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  return { similarSongs: { song: yield* loadSimilar({ ...input, allowAlbum: true }) } };
});

export const getSimilarSongs2 = Effect.fn("Subsonic.getSimilarSongs2")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  return { similarSongs2: { song: yield* loadSimilar({ ...input, allowAlbum: false }) } };
});

export const getTopSongs = Effect.fn("Subsonic.getTopSongs")(function* (input: {
  readonly params: SubsonicParams;
  readonly userId: string;
}) {
  const count = yield* countParam(input.params, { name: "count", fallback: 50 });
  const id = input.params.first("id");
  if (id !== undefined && id.length > 0) {
    const existing = yield* state.existingArtistIds([id]);
    if (!existing.has(id)) return yield* notFound("Artist");
    const trackIds = yield* repository.topTrackIdsForArtist({
      artistId: id,
      userId: input.userId,
      count,
    });
    return { topSongs: { song: yield* loadChildren({ trackIds, userId: input.userId }) } };
  }
  const artistName = input.params.first("artist");
  if (artistName === undefined || artistName.length === 0) {
    return yield* subsonicError(
      SubsonicErrorCode.missingParameter,
      "Required parameter is missing: artist or id",
    );
  }
  const artistId = yield* repository.findArtistIdByName(artistName);
  if (Option.isNone(artistId)) return { topSongs: { song: [] } };
  const trackIds = yield* repository.topTrackIdsForArtist({
    artistId: artistId.value,
    userId: input.userId,
    count,
  });
  return { topSongs: { song: yield* loadChildren({ trackIds, userId: input.userId }) } };
});
