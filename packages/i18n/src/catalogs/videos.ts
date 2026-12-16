import { defineCatalog } from "../define-catalog.ts";

export const videosCatalog = defineCatalog({
  fr: {
    "videos.title": "Clips",
    "videos.listTitle": "Tous les clips",
    "videos.listLabel": "Liste des clips",
    "videos.playerLabel": "Lecteur vidéo",
    "videos.playLabel": "Lire le clip {title}",
    "videos.emptyTitle": "Aucun clip",
    "videos.emptyText":
      "Dépose des fichiers MP4 ou WebM dans le dossier d’import puis relance un scan.",
    "videos.loadFailed": "Impossible de charger les clips.",
    "videos.resolution": "{width} × {height}",
  },
  en: {
    "videos.title": "Videos",
    "videos.listTitle": "All clips",
    "videos.listLabel": "Video clip list",
    "videos.playerLabel": "Video player",
    "videos.playLabel": "Play clip {title}",
    "videos.emptyTitle": "No videos",
    "videos.emptyText": "Drop MP4 or WebM files into the import folder and run a scan.",
    "videos.loadFailed": "Could not load videos.",
    "videos.resolution": "{width} × {height}",
  },
});
