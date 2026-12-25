import type { Translation } from "../../define-catalog.ts";
import type { artistsCatalog as French } from "../fr/artists.ts";

export const artistsCatalog: Translation<typeof French> = {
  "artists.title": "Artists",
  "artists.empty.title": "No artist",
  "artists.empty.text": "Your artists show up here as soon as you add music.",
  "artists.empty.cta": "Discover music",
  "artists.loadFailed": "Could not load your artists.",
  "artists.filterPlaceholder": "Filter artists…",
  "artists.filterEmpty": "No artist matches this search.",
  "artists.favoritesEmpty": "No favorite artist yet. Add a heart on an artist's page.",
  "artists.sort.label": "Sort artists",
  "artists.sort.name": "Name (A–Z)",
  "artists.sort.albumsDesc": "Albums",
  "artists.sort.tracksDesc": "Tracks",
};
