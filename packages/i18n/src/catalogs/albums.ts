import { defineCatalog } from "../define-catalog.ts";

export const albumsCatalog = defineCatalog({
  fr: {
    "albums.title": "Albums",
    "albums.empty.title": "Aucun album",
    "albums.empty.text": "Tes albums apparaissent ici dès que tu ajoutes de la musique.",
    "albums.empty.cta": "Découvrir de la musique",
    "albums.play": "Lire l'album {title}",
    "albums.playFailed": "Impossible de lire « {title} ».",
    "albums.loadFailed": "Impossible de charger tes albums.",
  },
  en: {
    "albums.title": "Albums",
    "albums.empty.title": "No album",
    "albums.empty.text": "Your albums show up here as soon as you add music.",
    "albums.empty.cta": "Discover music",
    "albums.play": "Play the album {title}",
    "albums.playFailed": "Could not play “{title}”.",
    "albums.loadFailed": "Could not load your albums.",
  },
});
