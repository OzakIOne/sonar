import { defineCatalog } from "../define-catalog.ts";

export const artistsCatalog = defineCatalog({
  fr: {
    "artists.title": "Artistes",
    "artists.empty.title": "Aucun artiste",
    "artists.empty.text": "Tes artistes apparaissent ici dès que tu ajoutes de la musique.",
    "artists.empty.cta": "Découvrir de la musique",
    "artists.loadFailed": "Impossible de charger tes artistes.",
    "artists.filterPlaceholder": "Filtrer les artistes…",
    "artists.filterEmpty": "Aucun artiste ne correspond à cette recherche.",
    "artists.sort.label": "Trier les artistes",
    "artists.sort.name": "Nom (A–Z)",
    "artists.sort.albumsDesc": "Albums",
    "artists.sort.tracksDesc": "Pistes",
  },
  en: {
    "artists.title": "Artists",
    "artists.empty.title": "No artist",
    "artists.empty.text": "Your artists show up here as soon as you add music.",
    "artists.empty.cta": "Discover music",
    "artists.loadFailed": "Could not load your artists.",
    "artists.filterPlaceholder": "Filter artists…",
    "artists.filterEmpty": "No artist matches this search.",
    "artists.sort.label": "Sort artists",
    "artists.sort.name": "Name (A–Z)",
    "artists.sort.albumsDesc": "Albums",
    "artists.sort.tracksDesc": "Tracks",
  },
});
