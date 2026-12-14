import { defineCatalog } from "../define-catalog.ts";

export const releasesCatalog = defineCatalog({
  fr: {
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
  },
  en: {
    "releases.title": "New releases",
    "releases.upcoming": "Upcoming",
    "releases.recent": "Recent releases",
    "releases.empty": "No recent or upcoming release for the artists you follow.",
    "releases.noFollows": "You don't follow any artist yet. Open an artist page and click Follow.",
    "releases.noProvider":
      "Lidarr is not configured or does not answer: new releases are unavailable. Your follows are kept.",
    "releases.followed": "Followed artists",
    "releases.untracked": "Not found or ambiguous in Lidarr: {names}",
    "releases.owned": "In the library",
    "releases.request": "Request",
    "releases.requesting": "Requesting…",
    "releases.requestLabel": "Request {title}",
    "releases.requestSent": "Request sent to Lidarr.",
    "releases.requestDuplicate": "This release is already in the library.",
    "releases.requestFailed": "The request failed.",
    "releases.requestOwnerOnly": "Only the server owner can request a release.",
    "releases.noDate": "Unknown date",
  },
});
