import { Effect } from "effect";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";

export const playAlbum = (albumId: string): Effect.Effect<void, ApiFailure> =>
  fetchFailure(() => api.library.album(albumId)).pipe(
    Effect.flatMap((album) =>
      album.tracks.length === 0
        ? Effect.fail(new ApiFailure({ code: "empty_album", detail: "", status: 0 }))
        : Effect.sync(() => playQueue({ tracks: album.tracks, start: 0 })),
    ),
  );
