import { Route } from "effect/ui";
import { Schema } from "effect";

export const AppRoute = Route.union({
  Home: Route.make("/"),
  Library: Route.make("/library", {
    search: {
      q: Schema.optional(Schema.String),
      sort: Schema.optional(Schema.String),
      tagId: Schema.optional(Schema.String),
    },
  }),
  Albums: Route.make("/albums", {
    search: {
      q: Schema.optional(Schema.String),
      sort: Schema.optional(Schema.String),
    },
  }),
  Album: Route.make("/albums/:albumId", { params: { albumId: Schema.String } }),
  Artists: Route.make("/artists", {
    search: {
      q: Schema.optional(Schema.String),
      sort: Schema.optional(Schema.String),
    },
  }),
  Artist: Route.make("/artists/:artistId", { params: { artistId: Schema.String } }),
  Tags: Route.make("/tags", {
    search: {
      q: Schema.optional(Schema.String),
    },
  }),
  Playlists: Route.make("/playlists"),
  Playlist: Route.make("/playlists/:playlistId", { params: { playlistId: Schema.String } }),
  Discover: Route.make("/discover"),
  Releases: Route.make("/releases"),
  Query: Route.make("/query", {
    search: { query: Schema.optional(Schema.String) },
  }),
  Queue: Route.make("/queue"),
  History: Route.make("/history"),
  Rooms: Route.make("/rooms"),
  RoomInvitation: Route.make("/rooms/invitations/:invitationId", {
    params: { invitationId: Schema.String },
  }),
  Room: Route.make("/rooms/:roomId", { params: { roomId: Schema.String } }),
  Blends: Route.make("/blends"),
  Blend: Route.make("/blends/:blendId", { params: { blendId: Schema.String } }),
  Recap: Route.make("/recap", { search: { year: Schema.optional(Schema.String) } }),
  Offline: Route.make("/offline"),
  Imports: Route.make("/imports"),
  Plugins: Route.make("/plugins"),
  Plugin: Route.make("/plugins/:pluginId", { params: { pluginId: Schema.String } }),
  Settings: Route.make("/settings"),
  Login: Route.make("/login"),
  NotFound: Route.make("/*"),
});
