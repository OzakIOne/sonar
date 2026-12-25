import type { Translation } from "../../define-catalog.ts";
import type { countCatalog as French } from "../fr/count.ts";

export const countCatalog: Translation<typeof French> = {
  "count.tracks.one": "{count} track",
  "count.tracks.other": "{count} tracks",
  "count.clips.one": "{count} clip",
  "count.clips.other": "{count} clips",
  "count.albums.one": "{count} album",
  "count.albums.other": "{count} albums",
  "count.artists.one": "{count} artist",
  "count.artists.other": "{count} artists",
  "count.playlists.one": "{count} playlist",
  "count.playlists.other": "{count} playlists",
  "count.tags.one": "{count} tag",
  "count.tags.other": "{count} tags",
  "count.results.one": "{count} result",
  "count.results.other": "{count} results",
  "count.duration.underMinute": "< 1 min",
  "count.duration.minutes": "{minutes} min",
  "count.duration.hours": "{hours} h",
  "count.duration.hoursMinutes": "{hours} h {minutes} min",
};
