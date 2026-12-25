import type { Translation } from "../../define-catalog.ts";
import type { recapCatalog as French } from "../fr/recap.ts";

export const recapCatalog: Translation<typeof French> = {
  "recap.title": "My {year}",
  "recap.entry": "My year",
  "recap.brand": "Sonar · my year",
  "recap.previousYear": "Previous year",
  "recap.nextYear": "Next year",
  "recap.minutes": "minutes",
  "recap.tracks": "tracks",
  "recap.topTracks": "Top tracks",
  "recap.topArtists": "Top artists",
  "recap.peakMonth": "Top month: {month}",
  "recap.topGenre": "Genre: {genre}",
  "recap.download": "Download image",
  "recap.share": "Share",
  "recap.shareTitle": "My {year} on Sonar",
  "recap.exportFailed": "Could not create the recap image.",
  "recap.emptyTitle": "Nothing played in {year}",
  "recap.emptyBody": "The recap fills up as you listen.",
  "recap.emptyCta": "Browse the library",
  "recap.error": "Could not compute the recap.",
  "recap.retry": "Retry",
  "recap.cardLabel": "{year} recap card",
};
