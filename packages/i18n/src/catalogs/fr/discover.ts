import { defineFrench } from "../../define-catalog.ts";

export const discoverCatalog = defineFrench({
  "discover.title": "Découvrir",
  "discover.recommendations.title": "Recommandé pour toi",
  "discover.recommendations.description":
    "Des morceaux de ta bibliothèque, classés par les écoutes de la communauté ListenBrainz.",
  "discover.recommendations.loading": "Chargement des recommandations…",
  "discover.recommendations.loadFailed": "Impossible de charger les recommandations.",
  "discover.recommendations.play": "Lire les recommandations",
  "discover.recommendations.preparing": "Préparation de la lecture…",
  "discover.recommendations.playFailed":
    "Impossible de lancer la lecture. Réessaie ou recharge les recommandations.",
  "discover.recommendations.save": "Enregistrer en playlist",
  "discover.recommendations.saving": "Enregistrement…",
  "discover.recommendations.saved": "Playlist « {name} » créée.",
  "discover.recommendations.saveFailed": "Impossible de créer la playlist.",
  "discover.recommendations.saveName": "Recommandé pour toi — {date}",
  "discover.recommendations.empty.noSignal":
    "Lie ton compte ListenBrainz et écoute quelques morceaux pour obtenir des recommandations.",
  "discover.recommendations.empty.noLocalMatch":
    "Aucune de ces propositions n'est dans ta bibliothèque pour l'instant.",
  "discover.recommendations.empty.disabled": "Ce serveur a désactivé les recommandations externes.",
  "discover.recommendations.basis.collaborative": "Recommandé par ListenBrainz",
  "discover.recommendations.basis.similar": "Proche de « {title} »",
  "discover.mix.title": "Mon mix de la semaine",
  "discover.mix.description": "Une sélection de ta bibliothèque, à partir de tes écoutes récentes.",
  "discover.mix.open": "Voir la sélection",
  "discover.mix.close": "Masquer la sélection",
  "discover.mix.loading": "Chargement du mix…",
  "discover.mix.loadFailed": "Impossible de charger le mix de la semaine.",
  "discover.mix.insufficientSignal":
    "Pas encore assez d’écoutes avec des tags de genre ou d’humeur pour préparer ton mix.",
  "discover.mix.noCandidate":
    "Aucun morceau de ta bibliothèque ne correspond à ton mix cette semaine.",
  "discover.mix.play": "Lire le mix",
  "discover.mix.preparing": "Préparation de la lecture…",
  "discover.mix.playFailed":
    "Impossible de lancer le mix. Réessaie ou rouvre la sélection pour l’actualiser.",
  "discover.search.label": "Rechercher chez un fournisseur",
  "discover.search.placeholder": "Titre, artiste, album…",
  "discover.search.submit": "Chercher",
  "discover.empty":
    "Cherche un titre ou un artiste chez un fournisseur. Rien n'est téléchargé sans ton clic.",
  "discover.noResults": "Aucun résultat pour « {query} ».",
  "discover.noProvider": "Aucun fournisseur n'est configuré sur ce serveur.",
  "discover.results": "Résultats",
  "discover.add": "Ajouter",
  "discover.addLabel": "Ajouter {title} à ta bibliothèque",
  "discover.adding": "Ajout…",
  "discover.requests": "Demandes récentes",
  "discover.duplicate": "Tu as déjà ce morceau dans ta bibliothèque.",
  "discover.sent": "Demande envoyée.",
  "discover.failed": "Le téléchargement a échoué.",
  "discover.status.queued": "En attente",
  "discover.status.resolving": "Recherche",
  "discover.status.downloading": "Téléchargement",
  "discover.status.importing": "Import",
  "discover.status.done": "Ajouté",
  "discover.status.failed": "Échec",
  "discover.status.canceled": "Annulé",
});
