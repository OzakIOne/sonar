import { Effect, Schema } from "effect";
import { Query } from "sigil/query";
import { api } from "../lib/client.ts";
import { MoveDirection, positionBetween } from "./playlist-order.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { PlaylistFolderList } from "./schemas.ts";

export const ListPlaylistFolders = Query.make({
  name: "playlists/ListPlaylistFolders",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.playlistFolders.list({ limit: 200 })).pipe(
      Effect.flatMap(decodeInto(PlaylistFolderList)),
    ),
  keys: () => [sonarKeys("playlists")],
  staleTime: 5_000,
});

export const FolderMove = Schema.Struct({
  folderId: Schema.String,
  name: Schema.String,
  position: Schema.Number,
  destination: Schema.Number,
});

type PositionedFolder = {
  readonly id: string;
  readonly name: string;
  readonly position: number;
};

export const planFolderMove = (input: {
  readonly folders: ReadonlyArray<PositionedFolder>;
  readonly folderId: string;
  readonly direction: typeof MoveDirection.Type;
}): typeof FolderMove.Type | "edge" | "gap" => {
  const index = input.folders.findIndex((folder) => folder.id === input.folderId);
  const folder = input.folders[index];
  const destination = input.direction === "up" ? index - 1 : index + 1;
  const neighbor = input.folders[destination];
  if (folder === undefined || neighbor === undefined) return "edge";
  const up = input.direction === "up";
  const position = positionBetween({
    lower: up ? (input.folders[destination - 1]?.position ?? null) : neighbor.position,
    upper: up ? neighbor.position : (input.folders[destination + 1]?.position ?? null),
  });
  if (position === null) return "gap";
  return { folderId: folder.id, name: folder.name, position, destination };
};
