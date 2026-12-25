import type { Translation } from "../../define-catalog.ts";
import type { importsCatalog as French } from "../fr/imports.ts";

export const importsCatalog: Translation<typeof French> = {
  "imports.title": "Imports",
  "imports.intro":
    "Bring in your YouTube Music playlists and likes. Tracks missing from your library stay in the report; nothing is downloaded.",
  "imports.how.title": "Import a YouTube Music export",
  "imports.how.step1": "Download your YouTube Music export (.json) from Google Takeout.",
  "imports.how.step2": "Copy the file into your server's import folder.",
  "imports.how.step3": "Enter its full path on the server below.",
  "imports.path.label": "File path on the server",
  "imports.path.placeholder": "…/imports/ytmusic.json",
  "imports.path.required": "Enter the file path.",
  "imports.submit": "Import",
  "imports.started": "Import started.",
  "imports.finished": "Import finished.",
  "imports.failed": "The import failed.",
  "imports.error.outside": "This file is not in the server's import folder.",
  "imports.error.missing": "File not found on the server. Check the path.",
  "imports.error.generic": "Import failed. Try again.",
  "imports.history": "History",
  "imports.empty": "No import yet.",
  "imports.loadFailed": "Could not load the history.",
  "imports.source.ytmusic": "YouTube Music",
  "imports.status.queued": "Waiting",
  "imports.status.running": "Running",
  "imports.status.succeeded": "Finished",
  "imports.status.failed": "Failed",
  "imports.resolved.one": "{count} matched",
  "imports.resolved.other": "{count} matched",
  "imports.unresolved.one": "{count} not found",
  "imports.unresolved.other": "{count} not found",
};
