import { defineCatalog } from "../define-catalog.ts";

export const errorCatalog = defineCatalog({
  fr: {
    "error.generic": "Échec : {code}",
    "error.loadFailed": "Impossible de charger les données. Réessaie.",
    "error.retry": "Réessayer",
    "error.network": "Serveur injoignable. Vérifie ta connexion.",
  },
  en: {
    "error.generic": "Failed: {code}",
    "error.loadFailed": "Could not load the data. Try again.",
    "error.retry": "Retry",
    "error.network": "Server unreachable. Check your connection.",
  },
});
