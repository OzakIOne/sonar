import type { Translation } from "../../define-catalog.ts";
import type { tagsCatalog as French } from "../fr/tags.ts";

export const tagsCatalog: Translation<typeof French> = {
  "tags.add": "Add a tag",
  "tags.searchPlaceholder": "Search a tag to add…",
  "tags.searchEmpty": "No tag matches this search.",
  "tags.remove": "Remove {tag}",
  "tags.inherited": "inherited from {source}",
  "tags.source.album": "the album",
  "tags.source.artist": "the artist",
  "tags.source.track": "the track",
  "tags.provenance.auto": "auto",
  "tags.provenance.import": "imported",
  "tags.none": "No tag yet.",
  "tags.emptyCatalog": "No tags available. Create one in Tags.",
  "tags.loadFailed": "Could not load tags.",
  "tags.saveFailed": "Tags could not be saved. Nothing changed.",
};
