import type { Translation } from "../../define-catalog.ts";
import type { albumsCatalog as French } from "../fr/albums.ts";

export const albumsCatalog: Translation<typeof French> = {
  "albums.title": "Albums",
  "albums.empty.title": "No album",
  "albums.empty.text": "Your albums show up here as soon as you add music.",
  "albums.empty.cta": "Discover music",
  "albums.play": "Play the album {title}",
  "albums.playFailed": "Could not play “{title}”.",
  "albums.loadFailed": "Could not load your albums.",
  "albums.filterPlaceholder": "Filter albums or artists…",
  "albums.filterEmpty": "No album matches this search.",
  "albums.favoritesEmpty": "No favorite album yet. Add a heart on an album's page.",
  "albums.sort.label": "Sort albums",
  "albums.sort.title": "Title (A–Z)",
  "albums.sort.artist": "Artist (A–Z)",
  "albums.sort.yearDesc": "Year (newest)",
  "albums.sort.tracksDesc": "Track count",
};
