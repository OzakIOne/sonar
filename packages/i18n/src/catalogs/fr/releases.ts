import { defineFrench } from "../../define-catalog.ts";

export const releasesCatalog = defineFrench({
  "releases.title": "Nouvelles sorties",
  "releases.upcoming": "À venir",
  "releases.recent": "Sorties récentes",
  "releases.empty": "Aucune sortie récente ou à venir pour les artistes que tu suis.",
  "releases.noFollows":
    "Tu ne suis encore aucun artiste. Ouvre la page d'un artiste et clique sur Suivre.",
  "releases.noProvider":
    "Ce serveur n'a aucune source de sorties qui répond (MusicBrainz ou Lidarr). Tes suivis restent enregistrés.",
  "releases.followed": "Artistes suivis",
  "releases.pending": "Recherche en cours sur MusicBrainz : {names}",
  "releases.ambiguous":
    "Plusieurs artistes portent ce nom, leurs sorties ne sont pas affichées : {names}",
  "releases.notFound": "Introuvables : {names}",
  "releases.singles": "Singles ({count})",
  "releases.onlySingles": "Il n'y a que des singles sur cette période.",
  "releases.view": "Voir sur MusicBrainz",
  "releases.viewLabel": "Voir sur MusicBrainz : {title}",
  "releases.owned": "Dans la bibliothèque",
  "releases.ownedLabel": "Dans la bibliothèque : {title}",
  "releases.request": "Demander",
  "releases.requesting": "Demande…",
  "releases.requestLabel": "Demander {title}",
  "releases.requestSent": "Demande envoyée à Lidarr.",
  "releases.requestDuplicate": "Cette sortie est déjà dans la bibliothèque.",
  "releases.requestFailed": "La demande a échoué.",
  "releases.requestOwnerOnly": "Seul le propriétaire du serveur peut demander une sortie.",
  "releases.noDate": "Date inconnue",
});
