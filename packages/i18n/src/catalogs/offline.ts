import { defineCatalog } from "../define-catalog.ts";

export const offlineCatalog = defineCatalog({
  fr: {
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
  },
  en: {
    "offline.size": "{size} of {limit}",
    "offline.title": "Offline",
    "offline.used": "{size} used",
    "offline.note":
      "On iPhone, Safari may delete these files if you do not open Sonar for several weeks.",
    "offline.unsupported": "This browser cannot play music offline.",
    "offline.empty.title": "Nothing on this device",
    "offline.empty.text": "Keep tracks on this device from the ⋯ menu in your library.",
    "offline.empty.cta": "Go to the library",
    "offline.remove": "Remove",
    "offline.removeLabel": "Remove {title} from this device",
    "offline.removeFailed": "Could not remove this track.",
    "offline.playUnavailable":
      "File unavailable on this device. Download it again when you're online.",
    "offline.playLocked": "Sign back in to the account that signed out to play downloads.",
    "offline.refresh": "Refresh",
    "offline.unit.kb": "{value} KB",
    "offline.unit.mb": "{value} MB",
    "offline.unit.gb": "{value} GB",
  },
});
