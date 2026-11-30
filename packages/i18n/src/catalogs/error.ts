import { defineCatalog } from "../define-catalog.ts";

export const errorCatalog = defineCatalog({
  fr: {
    "error.generic": "Échec : {code}",
    "error.retry": "Réessayer",
  },
  en: {
    "error.generic": "Failed: {code}",
    "error.retry": "Retry",
  },
});
