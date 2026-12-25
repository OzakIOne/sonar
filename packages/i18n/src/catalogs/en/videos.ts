import type { Translation } from "../../define-catalog.ts";
import type { videosCatalog as French } from "../fr/videos.ts";

export const videosCatalog: Translation<typeof French> = {
  "videos.title": "Videos",
  "videos.listTitle": "All clips",
  "videos.listLabel": "Video clip list",
  "videos.playerLabel": "Video player",
  "videos.playLabel": "Play clip {title}",
  "videos.emptyTitle": "No videos",
  "videos.emptyText": "Drop MP4 or WebM files into the import folder and run a scan.",
  "videos.loadFailed": "Could not load videos.",
  "videos.resolution": "{width} × {height}",
};
