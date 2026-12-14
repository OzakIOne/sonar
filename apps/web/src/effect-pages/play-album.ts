import { Command } from "effect/ui";
import { Effect, Schema } from "effect";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";
import { ApiFailure, fetchFailure } from "./queries.ts";

export class PlayAlbum extends Command.Service<PlayAlbum>()("sonar/web/PlayAlbum", {
  args: { albumId: Schema.String },
  error: ApiFailure,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ albumId }) =>
    fetchFailure(() => api.library.album(albumId)).pipe(
      Effect.flatMap((album) =>
        album.tracks.length === 0
          ? Effect.fail(new ApiFailure({ code: "empty_album", detail: "", status: 0 }))
          : Effect.sync(() => playQueue({ tracks: album.tracks, start: 0 })),
      ),
    ),
  );
}
