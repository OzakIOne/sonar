import { defineCatalog } from "../define-catalog.ts";

export const historyCatalog = defineCatalog({
  fr: {
    "history.title": "Historique",
    "history.today": "Aujourd'hui",
    "history.yesterday": "Hier",
    "history.emptyTitle": "Aucune écoute pour l'instant",
    "history.emptyBody": "Les morceaux écoutés apparaissent ici, jour par jour.",
    "history.emptyCta": "Parcourir la bibliothèque",
    "history.error": "Impossible de charger l'historique.",
    "history.retry": "Réessayer",
    "history.loadMore": "Charger plus",
    "history.loading": "Chargement…",
  },
  en: {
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
  },
});
