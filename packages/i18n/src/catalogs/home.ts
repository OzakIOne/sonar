import { defineCatalog } from "../define-catalog.ts";

export const homeCatalog = defineCatalog({
  fr: {
    "home.title": "Accueil",
    "home.missingOne":
      "1 piste masquée : son fichier est introuvable, un disque est sans doute débranché. Rebranche-le puis relance un scan.",
    "home.missingMany":
      "{count} pistes masquées : leurs fichiers sont introuvables, un disque est sans doute débranché. Rebranche-le puis relance un scan.",
    "home.seeAll": "Tout voir",
    "home.moods": "Tes ambiances",
    "home.replay": "Réécouter",
    "home.latest": "Derniers ajouts",
    "home.playlists": "Tes playlists",
    "home.playlists.new": "Nouvelle playlist",
    "home.playlists.empty": "Pas encore de playlist. Regroupe tes morceaux préférés en une.",
    "home.albums": "Nouveautés",
    "home.artists": "Tes artistes",
    "home.signedOut": "Connecte-toi pour retrouver ton accueil.",
    "home.empty.title": "Ta bibliothèque est vide",
    "home.empty.text": "Cherche des morceaux chez un fournisseur pour commencer.",
    "home.empty.cta": "Découvrir",
    "home.play": "Lire {title}",
    "home.playFailed": "Impossible de lire « {title} ».",
    "home.playlist.manual": "Manuelle",
    "home.playlist.auto": "Automatique",
    "home.playlist.hybrid": "Hybride",
  },
  en: {
    "home.title": "Home",
    "home.missingOne":
      "1 track hidden: its file cannot be found, a disk is probably disconnected. Plug it back in, then run a scan.",
    "home.missingMany":
      "{count} tracks hidden: their files cannot be found, a disk is probably disconnected. Plug it back in, then run a scan.",
    "home.seeAll": "See all",
    "home.moods": "Your moods",
    "home.replay": "Play again",
    "home.latest": "Recently added",
    "home.playlists": "Your playlists",
    "home.playlists.new": "New playlist",
    "home.playlists.empty": "No playlist yet. Group your favourite tracks into one.",
    "home.albums": "New releases",
    "home.artists": "Your artists",
    "home.signedOut": "Sign in to see your home.",
    "home.empty.title": "Your library is empty",
    "home.empty.text": "Search a provider for tracks to get started.",
    "home.empty.cta": "Discover",
    "home.play": "Play {title}",
    "home.playFailed": "Could not play “{title}”.",
    "home.playlist.manual": "Manual",
    "home.playlist.auto": "Automatic",
    "home.playlist.hybrid": "Hybrid",
  },
});
