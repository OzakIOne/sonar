import { defineFrench } from "../../define-catalog.ts";

export const errorCatalog = defineFrench({
  "error.generic": "Échec : {code}",
  "error.loadFailed": "Impossible de charger les données. Réessaie.",
  "error.retry": "Réessayer",
  "error.retrying": "Nouvelle tentative…",
  "error.network": "Serveur injoignable. Vérifie ta connexion.",
  "error.authRequired": "Connecte-toi pour afficher et configurer ce panneau.",
  "error.signIn": "Se connecter",
  "error.forbidden": "Accès réservé au propriétaire du serveur.",
  "error.httpDetail": "Erreur HTTP {status} — {detail}",
  "error.httpStatus": "Erreur HTTP {status}",
});
