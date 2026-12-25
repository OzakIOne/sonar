import type { Translation } from "../../define-catalog.ts";
import type { paletteCatalog as French } from "../fr/palette.ts";

export const paletteCatalog: Translation<typeof French> = {
  "palette.label": "Command palette",
  "palette.placeholder": "An action, a page, a track…",
  "palette.section.actions": "Actions",
  "palette.section.goTo": "Go to",
  "palette.section.tracks": "Tracks",
  "palette.section.albums": "Albums",
  "palette.section.artists": "Artists",
  "palette.action.togglePlay": "Play / Pause",
  "palette.action.next": "Next track",
  "palette.action.shuffle": "Shuffle",
  "palette.action.newPlaylist": "New playlist",
  "palette.action.queue": "Go to the queue",
  "palette.action.imports": "Imports",
  "palette.action.plugins": "Extensions",
  "palette.action.settings": "Settings",
  "palette.action.openPlayingAlbum": "Go to current album",
  "palette.hint.album": "Album",
  "palette.hint.artist": "Artist",
  "palette.empty": "No result for “{query}”.",
  "palette.searching": "Searching…",
  "palette.failed": "Search failed.",
};
