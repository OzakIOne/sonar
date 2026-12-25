import type { Translation } from "../../define-catalog.ts";
import type { historyCatalog as French } from "../fr/history.ts";

export const historyCatalog: Translation<typeof French> = {
  "history.title": "History",
  "history.today": "Today",
  "history.yesterday": "Yesterday",
  "history.emptyTitle": "Nothing played yet",
  "history.emptyBody": "Tracks you play show up here, day by day.",
  "history.emptyCta": "Browse the library",
  "history.error": "Could not load the history.",
  "history.retry": "Retry",
  "history.loadMore": "Load more",
  "history.loading": "Loading…",
};
