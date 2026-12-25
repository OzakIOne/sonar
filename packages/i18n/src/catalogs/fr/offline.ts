import { defineFrench } from "../../define-catalog.ts";

export const offlineCatalog = defineFrench({
  "offline.size": "{size} sur {limit}",
  "offline.title": "Hors-ligne",
  "offline.used": "{size} utilisés",
  "offline.note":
    "Sur iPhone, Safari peut effacer ces fichiers si tu n'ouvres pas Sonar pendant plusieurs semaines.",
  "offline.unsupported": "Ce navigateur ne permet pas d'écouter hors connexion.",
  "offline.empty.title": "Rien sur cet appareil",
  "offline.empty.text":
    "Garde des morceaux sur cet appareil depuis le menu ⋯ dans ta bibliothèque.",
  "offline.empty.cta": "Aller à la bibliothèque",
  "offline.remove": "Retirer",
  "offline.removeLabel": "Retirer {title} de cet appareil",
  "offline.removeFailed": "Impossible de retirer ce morceau.",
  "offline.playUnavailable":
    "Fichier indisponible sur cet appareil. Télécharge-le à nouveau une fois en ligne.",
  "offline.playLocked":
    "Reconnecte-toi au compte précédemment déconnecté pour lire les téléchargements.",
  "offline.refresh": "Actualiser",
  "offline.unit.kb": "{value} Ko",
  "offline.unit.mb": "{value} Mo",
  "offline.unit.gb": "{value} Go",
});
