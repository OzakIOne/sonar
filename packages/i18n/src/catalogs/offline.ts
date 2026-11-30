import { defineCatalog } from "../define-catalog.ts";

export const offlineCatalog = defineCatalog({
  fr: {
    "offline.pin": "Garder hors-ligne",
    "offline.size": "{size} sur {limit}",
    "offline.expired": "Téléchargement expiré, à refaire.",
  },
  en: {
    "offline.pin": "Keep offline",
    "offline.size": "{size} of {limit}",
    "offline.expired": "Download expired, download again.",
  },
});
