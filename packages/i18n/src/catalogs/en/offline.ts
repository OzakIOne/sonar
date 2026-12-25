import type { Translation } from "../../define-catalog.ts";
import type { offlineCatalog as French } from "../fr/offline.ts";

export const offlineCatalog: Translation<typeof French> = {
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
};
