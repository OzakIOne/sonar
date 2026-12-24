import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import {
  albumAnnotations,
  artistAnnotations,
  setAlbumRating,
  setAlbumStar,
  setArtistRating,
  setArtistStar,
  setTrackRating,
  trackAnnotations,
} from "./subsonic-state.ts";
import { setTrackFavorite } from "./track-favorites.ts";

export type AnnotationTarget = "track" | "album" | "artist";

interface AnnotatedItem {
  readonly userId: string;
  readonly targetType: AnnotationTarget;
  readonly targetId: string;
}

const annotationsOf = (item: AnnotatedItem) => {
  switch (item.targetType) {
    case "track":
      return trackAnnotations({ userId: item.userId, trackIds: [item.targetId] });
    case "album":
      return albumAnnotations({ userId: item.userId, albumIds: [item.targetId] });
    case "artist":
      return artistAnnotations({ userId: item.userId, artistIds: [item.targetId] });
  }
};

export const readAnnotation = Effect.fn("Annotations.read")(function* (item: AnnotatedItem) {
  const found = (yield* annotationsOf(item)).get(item.targetId);
  if (found === undefined) return null;
  return {
    targetType: item.targetType,
    targetId: item.targetId,
    favorite: found.starredAt !== null,
    rating: found.rating,
  };
});

const setFavorite = Effect.fn("Annotations.setFavorite")(function* (
  input: AnnotatedItem & { readonly favorite: boolean },
) {
  const { userId, targetId, favorite } = input;
  switch (input.targetType) {
    case "track":
      yield* setTrackFavorite({ userId, trackId: targetId, favorite });
      return;
    case "album":
      yield* setAlbumStar({ userId, albumId: targetId, starred: favorite });
      return;
    case "artist":
      yield* setArtistStar({ userId, artistId: targetId, starred: favorite });
  }
});

export const setFavorites = Effect.fn("Annotations.setFavorites")(function* (input: {
  readonly userId: string;
  readonly targets: ReadonlyArray<Pick<AnnotatedItem, "targetType" | "targetId">>;
  readonly favorite: boolean;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.forEach(
      input.targets,
      (target) => setFavorite({ ...target, userId: input.userId, favorite: input.favorite }),
      { discard: true },
    ),
  );
});

const setRating = (input: AnnotatedItem & { readonly rating: number }) => {
  const { userId, targetId, rating } = input;
  switch (input.targetType) {
    case "track":
      return setTrackRating({ userId, trackId: targetId, rating });
    case "album":
      return setAlbumRating({ userId, albumId: targetId, rating });
    case "artist":
      return setArtistRating({ userId, artistId: targetId, rating });
  }
};

export const changeAnnotation = Effect.fn("Annotations.change")(function* (
  input: AnnotatedItem & {
    readonly favorite: boolean | undefined;
    readonly rating: number | null | undefined;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      if ((yield* readAnnotation(input)) === null) return null;
      if (input.favorite !== undefined) {
        yield* setFavorite({ ...input, favorite: input.favorite });
      }
      if (input.rating !== undefined) yield* setRating({ ...input, rating: input.rating ?? 0 });
      return yield* readAnnotation(input);
    }),
  );
});
