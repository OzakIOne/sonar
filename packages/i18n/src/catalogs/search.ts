import { defineCatalog } from "../define-catalog.ts";

export const searchCatalog = defineCatalog({
  fr: {
    "search.label": "Rechercher dans la bibliothèque",
    "search.placeholder": "Rechercher un titre, un artiste, un album…",
    "search.empty": "Aucun résultat pour « {query} ».",
  },
  en: {
    "search.label": "Search the library",
    "search.placeholder": "Search a track, artist or album…",
    "search.empty": "No result for “{query}”.",
  },
});
