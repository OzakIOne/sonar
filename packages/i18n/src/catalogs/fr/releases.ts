import { defineFrench } from "../../define-catalog.ts";

export const releasesCatalog = defineFrench({
  "releases.title": "Nouvelles sorties",
  "releases.upcoming": "À venir",
  "releases.recent": "Sorties récentes",
  "releases.empty": "Aucune sortie récente ou à venir pour les artistes que tu suis.",
  "releases.noFollows":
    "Tu ne suis encore aucun artiste. Ouvre la page d'un artiste et clique sur Suivre.",
  "releases.noProvider":
    "Lidarr n'est pas configuré ou ne répond pas : les nouvelles sorties sont indisponibles. Tes suivis restent enregistrés.",
  "releases.followed": "Artistes suivis",
  "releases.untracked": "Introuvables ou homonymes dans Lidarr : {names}",
  "releases.owned": "Dans la bibliothèque",
  "releases.request": "Demander",
  "releases.requesting": "Demande…",
  "releases.requestLabel": "Demander {title}",
  "releases.requestSent": "Demande envoyée à Lidarr.",
  "releases.requestDuplicate": "Cette sortie est déjà dans la bibliothèque.",
  "releases.requestFailed": "La demande a échoué.",
  "releases.requestOwnerOnly": "Seul le propriétaire du serveur peut demander une sortie.",
  "releases.noDate": "Date inconnue",
});
