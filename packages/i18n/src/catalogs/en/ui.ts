import type { Translation } from "../../define-catalog.ts";
import type { uiCatalog as French } from "../fr/ui.ts";

export const uiCatalog: Translation<typeof French> = {
  "ui.confirm.cancel": "Cancel",
  "ui.toast.region": "Notifications",
  "ui.toast.close": "Close notification",
  "ui.unsaved.title": "Unsaved changes",
  "ui.unsaved.description": "If you leave this page, your changes will be lost.",
  "ui.unsaved.leave": "Leave",
  "ui.unsaved.stay": "Stay",
};
