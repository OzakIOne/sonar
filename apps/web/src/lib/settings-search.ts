export type SettingsItemId =
  | "account"
  | "family.accounts"
  | "account.subsonic"
  | "account.apiTokens"
  | "account.securityLog"
  | "account.serverKey"
  | "appearance"
  | "playback.autoplay"
  | "playback.sleepTimer"
  | "playback.notifications"
  | "playback.volumeBoost"
  | "playback.normalization"
  | "playback.equalizer"
  | "playback.transitions"
  | "playback.preload"
  | "playback.shortcuts"
  | "scrobbling.status"
  | "scrobbling.listenbrainz"
  | "scrobbling.lastfm"
  | "scrobbling.others"
  | "services.integrations"
  | "library.paths"
  | "library.scan"
  | "library.imports"
  | "library.offline"
  | "library.export"
  | "federation.servers"
  | "extensions.plugins"
  | "about.version";

interface SettingsSearchEntry {
  readonly id: SettingsItemId;
  readonly keywords: ReadonlyArray<string>;
  readonly ownerOnly?: true;
}

export const SETTINGS_SEARCH_ENTRIES: ReadonlyArray<SettingsSearchEntry> = [
  {
    id: "account",
    keywords: [
      "compte",
      "account",
      "connexion",
      "deconnexion",
      "connecter",
      "se deconnecter",
      "sign in",
      "sign out",
      "login",
      "logout",
      "session",
      "utilisateur",
      "appareil",
    ],
  },
  {
    id: "family.accounts",
    ownerOnly: true,
    keywords: [
      "famille",
      "family",
      "comptes",
      "accounts",
      "membres",
      "members",
      "utilisateurs",
      "users",
      "enfants",
      "mot de passe",
      "password",
    ],
  },
  {
    id: "account.subsonic",
    keywords: [
      "compte",
      "account",
      "subsonic",
      "opensubsonic",
      "clients",
      "applications",
      "apps",
      "mobile",
      "symfonium",
      "feishin",
      "substreamer",
      "dsub",
      "mot de passe",
      "password",
      "serveur",
      "server",
      "generer",
      "revoquer",
    ],
  },
  {
    id: "account.apiTokens",
    keywords: [
      "compte",
      "account",
      "api",
      "jeton",
      "jetons",
      "token",
      "tokens",
      "script",
      "scripts",
      "developpeur",
      "developer",
      "automatisation",
      "automation",
      "revoquer",
    ],
  },
  {
    id: "account.securityLog",
    keywords: [
      "compte",
      "account",
      "journal",
      "securite",
      "security",
      "log",
      "historique",
      "alertes",
      "alerts",
      "adresse",
      "ip",
      "activite",
    ],
  },
  {
    id: "account.serverKey",
    ownerOnly: true,
    keywords: [
      "compte",
      "account",
      "cle",
      "cle du serveur",
      "server key",
      "sonar_api_token",
      "serveur",
      "server",
      "acces",
      "access",
      "limiter",
      "couper",
    ],
  },
  {
    id: "appearance",
    keywords: [
      "apparence",
      "appearance",
      "theme",
      "themes",
      "couleurs",
      "colors",
      "sombre",
      "clair",
      "dark",
      "light",
      "oled",
      "catppuccin",
      "nord",
      "rose pine",
      "ambre",
      "plugin",
      "ui",
      "css",
    ],
  },
  {
    id: "playback.sleepTimer",
    keywords: [
      "lecture",
      "playback",
      "minuteur",
      "sommeil",
      "sleep",
      "timer",
      "minutes",
      "arret",
      "fin de piste",
      "nuit",
      "dodo",
    ],
  },
  {
    id: "playback.notifications",
    keywords: [
      "lecture",
      "playback",
      "notifications",
      "notification",
      "changement de piste",
      "systeme",
      "navigateur",
      "alertes",
      "track change",
    ],
  },
  {
    id: "playback.volumeBoost",
    keywords: [
      "lecture",
      "playback",
      "volume",
      "amplification",
      "boost",
      "200%",
      "200",
      "fort",
      "son",
      "gain",
      "web audio",
    ],
  },
  {
    id: "playback.autoplay",
    keywords: [
      "lecture",
      "playback",
      "lecture automatique",
      "autoplay",
      "auto",
      "radio",
      "similaires",
      "similar",
      "fin de file",
      "queue end",
      "continuer",
    ],
  },
  {
    id: "playback.normalization",
    keywords: [
      "lecture",
      "playback",
      "normalisation",
      "normalization",
      "volume",
      "ebu",
      "r128",
      "lufs",
      "-14",
      "replaygain",
      "loudness",
      "niveau",
      "clipping",
      "saturation",
    ],
  },
  {
    id: "playback.equalizer",
    keywords: [
      "lecture",
      "playback",
      "egaliseur",
      "equalizer",
      "eq",
      "bandes",
      "frequences",
      "basses",
      "bass",
      "voix",
      "vocal",
      "aigus",
      "treble",
      "nocturne",
      "night",
      "prereglage",
      "preset",
      "web audio",
      "son",
    ],
  },
  {
    id: "playback.transitions",
    keywords: [
      "lecture",
      "playback",
      "transitions",
      "enchainement",
      "sans coupure",
      "gapless",
      "fondu",
      "crossfade",
      "pistes",
      "silence",
    ],
  },
  {
    id: "playback.preload",
    keywords: [
      "lecture",
      "playback",
      "precharger",
      "prechargement",
      "preload",
      "cache",
      "avance",
      "pistes",
      "minutes",
      "train",
      "reseau",
    ],
  },
  {
    id: "playback.shortcuts",
    keywords: [
      "lecture",
      "playback",
      "raccourcis",
      "shortcuts",
      "clavier",
      "keyboard",
      "touches",
      "keybindings",
      "hotkeys",
      "lecteur",
    ],
  },
  {
    id: "scrobbling.status",
    keywords: [
      "scrobbling",
      "scrobble",
      "ecoutes",
      "envoyer",
      "historique",
      "en attente",
      "pending",
      "plays",
    ],
  },
  {
    id: "scrobbling.listenbrainz",
    keywords: ["scrobbling", "scrobble", "listenbrainz", "jeton", "token", "api"],
  },
  {
    id: "scrobbling.lastfm",
    keywords: ["scrobbling", "scrobble", "last.fm", "lastfm", "connecter", "deconnecter"],
  },
  {
    id: "scrobbling.others",
    keywords: [
      "scrobbling",
      "scrobble",
      "libre.fm",
      "librefm",
      "rocksky",
      "maloja",
      "koito",
      "listenbrainz",
      "compatible",
      "autres services",
      "other services",
      "plugin",
    ],
  },
  {
    id: "library.paths",
    ownerOnly: true,
    keywords: [
      "bibliotheque",
      "library",
      "dossiers",
      "folders",
      "chemins",
      "paths",
      "inbox",
      "disque",
      "disk",
      "telechargement",
    ],
  },
  {
    id: "library.scan",
    ownerOnly: true,
    keywords: [
      "bibliotheque",
      "library",
      "scanner",
      "scan",
      "analyser",
      "rescan",
      "indexer",
      "index",
      "nouvelles pistes",
      "new tracks",
      "fichiers",
      "files",
    ],
  },
  {
    id: "services.integrations",
    ownerOnly: true,
    keywords: [
      "services",
      "services externes",
      "external services",
      "integrations",
      "lidarr",
      "profil",
      "profile",
      "last.fm",
      "lastfm",
      "recherche",
      "search",
      "deezer",
      "musicbrainz",
      "listenbrainz",
      "recommandations",
      "recommendations",
      "paroles",
      "lyrics",
      "lrclib",
      "acquisition",
      "telechargement",
      "etat",
      "status",
    ],
  },
  {
    id: "library.imports",
    ownerOnly: true,
    keywords: ["bibliotheque", "library", "imports", "import", "youtube music", "ytm", "playlists"],
  },
  {
    id: "library.offline",
    keywords: [
      "bibliotheque",
      "library",
      "hors-ligne",
      "hors ligne",
      "offline",
      "telechargement",
      "cache",
      "appareil",
    ],
  },
  {
    id: "library.export",
    ownerOnly: true,
    keywords: [
      "bibliotheque",
      "library",
      "exporter",
      "export",
      "json",
      "sauvegarde",
      "backup",
      "tags",
      "playlists",
      "vues",
    ],
  },
  {
    id: "federation.servers",
    ownerOnly: true,
    keywords: [
      "federation",
      "serveurs relies",
      "linked servers",
      "serveurs",
      "servers",
      "pair",
      "peer",
      "jeton",
      "token",
    ],
  },
  {
    id: "extensions.plugins",
    keywords: ["extensions", "plugins", "plugin", "modules", "serveur", "addons"],
  },
  {
    id: "about.version",
    keywords: ["a propos", "about", "version", "serveur", "sonar", "info"],
  },
];

export const normalizeSettingsQuery = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");

const NORMALIZED_INDEX: ReadonlyArray<{
  readonly id: SettingsItemId;
  readonly ownerOnly: boolean;
  readonly haystack: string;
}> = SETTINGS_SEARCH_ENTRIES.map((entry) => ({
  id: entry.id,
  ownerOnly: entry.ownerOnly === true,
  haystack: normalizeSettingsQuery(entry.keywords.join(" ")),
}));

export const visibleSettingsItems = (
  query: string,
  viewer: { readonly owner: boolean },
): ReadonlySet<SettingsItemId> => {
  const tokens = normalizeSettingsQuery(query).split(" ");
  const matched = new Set<SettingsItemId>();
  for (const item of NORMALIZED_INDEX) {
    if (item.ownerOnly && !viewer.owner) continue;
    if (tokens.every((token) => item.haystack.includes(token))) {
      matched.add(item.id);
    }
  }
  return matched;
};

type SettingsSection = "account" | "playback" | "scrobbling" | "library";

export const hasSettingInSection = (
  visible: ReadonlySet<SettingsItemId>,
  section: SettingsSection,
): boolean => [...visible].some((id) => id === section || id.startsWith(`${section}.`));
