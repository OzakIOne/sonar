import { Option } from "effect";
import { describe, expect, it } from "vitest";
import { AppRoute } from "./app-route.ts";

const routes = [
  ["/", "Home"],
  ["/library", "Library"],
  ["/albums", "Albums"],
  ["/albums/album-1", "Album"],
  ["/artists", "Artists"],
  ["/artists/artist-1", "Artist"],
  ["/tags", "Tags"],
  ["/playlists", "Playlists"],
  ["/playlists/playlist-1", "Playlist"],
  ["/discover", "Discover"],
  ["/query", "Query"],
  ["/queue", "Queue"],
  ["/offline", "Offline"],
  ["/imports", "Imports"],
  ["/plugins", "Plugins"],
  ["/plugins/listening-stats", "Plugin"],
  ["/settings", "Settings"],
  ["/login", "Login"],
  ["/missing", "NotFound"],
];

describe("Sonar navigation", () => {
  it.each(routes)("preserves %s", (url, tag) => {
    const route = Option.getOrThrow(AppRoute.parse(url));
    expect(route._tag).toBe(tag);
    expect(AppRoute.print(route)).toBe(url);
  });

  it("preserves a deep link to a filtered library", () => {
    const route = Option.getOrThrow(
      AppRoute.parse("/library?q=%C3%A9t%C3%A9&sort=title&tagId=nuit"),
    );
    expect(route).toEqual({
      _tag: "Library",
      params: {},
      search: { q: "été", sort: "title", tagId: "nuit" },
    });
  });
});
