export type Locale = "fr" | "en";

export const catalogs = {
  fr: {
    "nav.home": "Accueil",
    "nav.albums": "Albums",
    "nav.artists": "Artistes",
    "nav.discover": "Découvrir",
    "nav.offline": "Hors-ligne",
    "nav.imports": "Imports",
    "nav.plugins": "Plugins",
    "nav.notFound": "Page introuvable.",
    "nav.library": "Bibliothèque",
    "nav.search": "Recherche",
    "nav.playlists": "Playlists",
    "nav.tags": "Tags",
    "nav.query": "Requête",
    "nav.queue": "File d'attente",
    "nav.settings": "Réglages",
    "search.placeholder": "Rechercher un titre, un artiste, un album…",
    "search.empty": "Aucun résultat pour « {query} ».",
    "library.empty": "Bibliothèque vide. Lance un scan depuis le serveur.",
    "player.play": "Lire",
    "player.pause": "Pause",
    "player.next": "Suivant",
    "player.previous": "Précédent",
    "player.loading": "Chargement du flux…",
    "player.retry": "Reprendre la lecture",
    "queue.empty": "La file est vide.",
    "tags.add": "Ajouter un tag",
    "tags.remove": "Retirer {tag}",
    "tags.inherited": "hérité de {source}",
    "playlist.create": "Créer une playlist",
    "playlist.rule": "Règle",
    "playlist.resolve": "Aperçu",
    "playlist.freeze": "Geler le contenu",
    "playlist.mode.manual": "Manuelle",
    "playlist.mode.auto": "Automatique",
    "playlist.mode.hybrid": "Hybride",
    "offline.pin": "Garder hors-ligne",
    "offline.size": "{size} sur {limit}",
    "offline.expired": "Téléchargement expiré, à refaire.",
    "settings.scrobbling": "Scrobble",
    "error.generic": "Échec : {code}",
    "error.retry": "Réessayer",
    "auth.signIn": "Se connecter",
    "auth.signOut": "Se déconnecter",
    "auth.signOutFailed": "Déconnexion impossible.",
    "auth.invalid": "Identifiants refusés.",
  },
  en: {
    "nav.home": "Home",
    "nav.albums": "Albums",
    "nav.artists": "Artists",
    "nav.discover": "Discover",
    "nav.offline": "Offline",
    "nav.imports": "Imports",
    "nav.plugins": "Plugins",
    "nav.notFound": "Page not found.",
    "nav.library": "Library",
    "nav.search": "Search",
    "nav.playlists": "Playlists",
    "nav.tags": "Tags",
    "nav.query": "Requête",
    "nav.queue": "Queue",
    "nav.settings": "Settings",
    "search.placeholder": "Search a track, artist or album…",
    "search.empty": "No result for “{query}”.",
    "library.empty": "Empty library. Run a scan on the server.",
    "player.play": "Play",
    "player.pause": "Pause",
    "player.next": "Next",
    "player.previous": "Previous",
    "player.loading": "Loading stream…",
    "player.retry": "Resume playback",
    "queue.empty": "The queue is empty.",
    "tags.add": "Add a tag",
    "tags.remove": "Remove {tag}",
    "tags.inherited": "inherited from {source}",
    "playlist.create": "Create a playlist",
    "playlist.rule": "Rule",
    "playlist.resolve": "Preview",
    "playlist.freeze": "Freeze content",
    "playlist.mode.manual": "Manual",
    "playlist.mode.auto": "Automatic",
    "playlist.mode.hybrid": "Hybrid",
    "offline.pin": "Keep offline",
    "offline.size": "{size} of {limit}",
    "offline.expired": "Download expired, download again.",
    "settings.scrobbling": "Scrobbling",
    "error.generic": "Failed: {code}",
    "error.retry": "Retry",
    "auth.signIn": "Sign in",
    "auth.signOut": "Sign out",
    "auth.signOutFailed": "Could not sign out.",
    "auth.invalid": "Credentials rejected.",
  },
} as const satisfies Record<Locale, Record<string, string>>;

export type MessageKey = keyof (typeof catalogs)["fr"];

export const defaultLocale: Locale = "fr";

const interpolate = (template: string, params: Readonly<Record<string, string | number>>): string =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });

export const translate = (
  locale: Locale,
  key: MessageKey,
  params: Readonly<Record<string, string | number>> = {},
): string => interpolate(catalogs[locale][key], params);

export const createTranslator =
  (locale: Locale) => (key: MessageKey, params?: Readonly<Record<string, string | number>>) =>
    translate(locale, key, params);
