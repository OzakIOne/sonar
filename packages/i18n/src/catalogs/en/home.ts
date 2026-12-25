import type { Translation } from "../../define-catalog.ts";
import type { homeCatalog as French } from "../fr/home.ts";

export const homeCatalog: Translation<typeof French> = {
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
};
