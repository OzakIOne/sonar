# Plugins sonar

sonar accepte des plugins **locaux, en TypeScript**, chargés au démarrage par le serveur. C'est du code de confiance exécuté dans le processus : un plugin peut lire les fichiers auxquels le serveur a accès. Il n'y a **pas de bac à sable** en v1 — n'installe que du code que tu as lu.

## Emplacement et chargement

```bash
SONAR_PLUGINS_DIR=./plugins pnpm --filter @sonar/server-effect server
```

- défaut : `./plugins` (relatif au répertoire de lancement) ;
- chaque sous-dossier contient `plugin.json` et un module `plugin.js`, `plugin.mjs`, `plugin.ts`, `index.js`… ;
- les erreurs de chargement sont journalisées sur stderr et **n'empêchent pas** le serveur de démarrer ;
- `apiVersion` doit valoir `1` ;
- `enabled: false` désactive un plugin sans le supprimer.

## `plugin.json`

```json
{
  "id": "listening-stats",
  "name": "Listening stats",
  "version": "1.0.0",
  "description": "Compte les scrobbles reçus.",
  "apiVersion": 1,
  "enabled": true,
  "actions": [
    { "name": "summary", "description": "Résumé des écoutes." }
  ]
}
```

`id` : `[a-z0-9][a-z0-9-]{1,48}`. Les actions déclarées ici sont les seules exposées.

## Module

```ts
import type { PluginContext } from "../../apps/server-effect/src/plugins/types.ts";

export default {
  hooks: {
    "play.recorded": async (payload, context) => {
      const state = (await context.storage.read()) ?? { plays: 0 };
      await context.storage.write({ plays: state.plays + 1 });
    },
  },
  actions: {
    summary: async (_input, context: PluginContext) => context.storage.read(),
  },
};
```

### Actions

Chaque action reçoit `(input, context)` et retourne n'importe quelle valeur JSON. Elle est appelée par :

```
POST /api/v1/plugins/{pluginId}/actions/{action}
{ "input": { ... } }
```

La réponse est `{ "ok": true, "result": ... }`. Session de propriétaire et CSRF obligatoires, erreurs du plugin → `500 plugin_error`. Les actions sont exécutées **en série** dans la requête : garde-les rapides, donne aux longues leur propre file, ou délègue à un job.

Une action qui déclare `"queue": "<nom>"` dans `plugin.json` attend seulement les actions de la même file : les autres actions et les hooks du plugin continuent pendant qu'elle travaille. En échange, son `storage` est en lecture seule et `write` lève une erreur. `plugins/streamrip/` y place `download`, `file`, `id` et `repair`.

Pour un travail long, le plugin détache le processus et rend un identifiant, puis expose une action de suivi qui lit l'état sur disque : `plugins/yt-dlp/` suit ce modèle avec `download`, `jobs` et `cancel`.

### Hooks

| Événement | Payload | Déclenché |
| --- | --- | --- |
| `play.recorded` | `{ playId, trackId, userId, playedAt, durationPlayedMs, source }` | après un scrobble au-dessus du seuil |
| `playlist.resolved` | `{ playlistId, itemCount, userId }` | après une résolution de playlist |

Un hook qui lève une erreur est journalisé et n'interrompt pas la requête.

### Services de scrobble

Un plugin peut ajouter des services où envoyer les écoutes ([S28](spec/features/S28-scrobblers-par-plugin.md)). Il les déclare dans `plugin.json` :

```json
{
  "scrobblers": [
    {
      "id": "maloja",
      "name": "Maloja",
      "description": "github.com/krateng/maloja",
      "fields": ["token"],
      "selfHosted": true
    }
  ]
}
```

`fields` choisit parmi `username`, `password` et `token`. `selfHosted: true` fait demander l'adresse au propriétaire. Le module fournit une entrée par `id` :

```ts
import type { PluginModule } from "../../packages/contract/src/plugin.ts";

export default {
  scrobblers: {
    maloja: {
      connect: async (fields, context) => ({
        status: "connected",
        username: null,
        credentials: { token: fields.token ?? "" },
      }),
      submit: async ({ credentials, scrobble }, context) => {},
    },
  },
} satisfies PluginModule;
```

- `connect` vérifie les identifiants et rend `{ status: "refused" }` si le service les refuse. Le serveur chiffre `credentials` : n'y mets jamais un mot de passe, seulement la session obtenue.
- `submit` envoie une écoute. Se terminer sans erreur veut dire « livrée » ; lever une erreur la garde en file.
- `context` donne `address`, `version`, `signal` (à passer à `fetch`, il coupe au délai) et `log`. Le message d'une erreur est enregistré en base : n'y mets aucun secret.
- Les deux fonctions s'exécutent hors de la file des actions et n'ont pas accès à `storage`.

### Contexte

- `userId`, `username`, `role` (actions) ;
- `inboxDir` (actions) : chemin absolu de l'inbox effective (`SONAR_INBOX_DIR`, sinon le réglage **Bibliothèque**, sinon `./data/inbox`) ; un téléchargeur y écrit ses fichiers au lieu de lire l'environnement ;
- `requestLibraryScan()` (actions) : lance un scan incrémental de l'inbox en arrière-plan, après le scan en cours s'il y en a un ; un plugin qui écrit des fichiers dans l'inbox l'appelle une fois ses fichiers en place, pour que la bibliothèque les voie sans scan manuel ;
- `storage.read()` / `storage.write(value)` : JSON persistant dans `${SONAR_DATA_DIR}/plugins/<id>/state.json` ; l'écriture passe par un temporaire unique puis un `rename`, et les actions sans `queue` comme les hooks d'un même plugin s'exécutent en série, si bien qu'un `read` puis `write` ne perd pas la modification d'un autre appel ;
- `log(message)`.

Pas d'accès direct aux services Effect en v1 ; un plugin peut appeler l'API HTTP sonar s'il a besoin de plus.

## Interface web, thèmes & personnalisation UI

Un plugin peut fournir **des thèmes complets** et **modifier l'interface** sans aucun rebuild client ni module JS serveur obligatoire (un dossier avec uniquement `plugin.json` + fichiers `.css` suffit) :

### Thèmes (`themes` dans `plugin.json`)

```json
{
  "id": "midnight-synth",
  "name": "Midnight Synth",
  "version": "1.0.0",
  "apiVersion": 1,
  "themes": [
    {
      "id": "synth-dark",
      "name": "Midnight Synth",
      "colorScheme": "dark",
      "themeColor": "#0e081a",
      "tokens": {
        "--surface-0": "#0e081a",
        "--surface-1": "#150d26",
        "--accent": "#ff6be6",
        "--radius-md": "12px"
      },
      "cssFile": "theme.css"
    }
  ]
}
```

- Chaque thème apparaît dans **Réglages → Apparence** avec son aperçu de couleurs et le badge du plugin.
- `tokens` accepte uniquement des propriétés CSS personnalisées `--*` validées côté serveur et côté client.
- `cssFile` (optionnel, fichier `.css` relatif dans le dossier du plugin, max 64 Kio) est filtré (pas de `@import`, `javascript:`, `expression(`, ni `</style`).

### Personnalisation UI (`ui` dans `plugin.json`)

```json
{
  "ui": {
    "cssFile": "ui.css",
    "slots": [
      {
        "slot": "sidebar.footer",
        "title": "Mon encart",
        "body": "Texte affiché dans la barre latérale.",
        "badge": "Plugin",
        "href": "/plugins",
        "action": "summary",
        "actionLabel": "Rafraîchir"
      }
    ]
  }
}
```

- `ui.cssFile` : feuille de style globale injectée quand le plugin UI est actif (activable/désactivable par appareil dans **Réglages → Apparence**).
- `ui.slots` : encarts déclaratifs (rendus en texte pur sans `innerHTML`) dans 4 emplacements : `sidebar.footer`, `player.badge`, `home.banner`, `settings.banner`. `href` n'accepte que les chemins relatifs `/...` et `https://...` ; `action` permet de déclencher une action serveur du plugin.

### Panneau générique

- `/plugins` liste les plugins, `/plugins/<id>` permet d'exécuter n'importe quelle action avec un input JSON.
- `/plugins/yt-dlp` ajoute au-dessus un panneau dédié pour le téléchargement, les réglages, les tâches et le diagnostic ; les actions brutes restent accessibles dessous.

## Exemples fournis

- `plugins/listening-stats/` : hook `play.recorded` + actions `summary` et `reset`. Visible dans `/plugins` dès que le serveur tourne avec `SONAR_PLUGINS_DIR=./plugins`.
- `plugins/midnight-synth/` : exemple de plugin purement thème + UI (`plugin.json` + `theme.css` + `ui.css`, `enabled: false` par défaut).
- `plugins/scrobblers/` : envoi des écoutes à Libre.fm, Rocksky, Maloja, Koito et aux serveurs compatibles ListenBrainz.
- `plugins/streamrip/` : téléchargeur Qobuz, Tidal, Deezer et SoundCloud. Actions `download`, `file`, `id`, `search`, `lastfm`, `resolve`, `repair`, `sources`, `config`, `login`, `database`, `downloaded` et `failed`, plus un CLI `rip` équivalent et un panneau dédié sur `/plugins/streamrip` : voir [plugins/streamrip/README.md](../plugins/streamrip/README.md).
- `plugins/yt-dlp/` : téléchargeur YouTube et autres sites via yt-dlp, dont le code Python vit derrière uv. Actions `doctor`, `info`, `search`, `download`, `jobs`, `cancel` et `config` : voir [plugins/yt-dlp/README.md](../plugins/yt-dlp/README.md).

## Dans l'image Docker

L'image serveur embarque `plugins/` et les dépendances de `streamrip` et `yt-dlp` dans `/app/plugins`, avec `SONAR_PLUGINS_DIR=/app/plugins`. Ajouter ou modifier un plugin demande donc de reconstruire l'image (`docker compose up -d --build`). Monter un dossier `plugins` de l'hôte par-dessus masquerait les dépendances installées dans l'image.

## Plugins écrits dans un autre langage

Un plugin peut déléguer à un autre langage dès qu'il garde un adaptateur TypeScript pour les actions. `plugins/yt-dlp/` en est l'exemple : le paquet Python est déclaré par un `pyproject.toml` et figé par `uv.lock`, et `uv run --frozen --no-dev` installe l'interpréteur et les dépendances dans `$SONAR_DATA_DIR/plugins/<id>/`.

- `SONAR_DATA_DIR/plugins/<id>/venv` : environnement Python, hors du dépôt. Le dossier du plugin, lui, peut être en lecture seule (l'image le copie dans `/app/plugins`), donc rien d'installable n'y est écrit.
- `SONAR_DATA_DIR/plugins/<id>/uv-cache` et `.../python` : cache uv et interpréteur téléchargé.
- Le premier appel demande du réseau vers PyPI ; les suivants sont locaux.
- L'image serveur embarque `uv`, pas de Python applicatif : l'interpréteur vient du lock.
- `uv` s'installe hors du dépôt (`SONAR_YTDLP_UV` pour yt-dlp) et jamais par un `pip install` global.

## Sécurité et limites

- Code de confiance, pas de sandbox ; ne charge que des plugins locaux relus.
- Le serveur réserve les actions aux propriétaires et exige un jeton CSRF. Les membres peuvent voir le catalogue des plugins mais ne peuvent pas exécuter leurs actions ni lire leur état partagé par ce biais.
- Un service de scrobble reçoit les identifiants que chaque compte lui confie : lis le plugin avant de t'y connecter.
- Les plugins ne peuvent pas déclarer de routes HTTP arbitraires : uniquement des actions nommées.
- Pas de rechargement à chaud : redémarre le serveur après modification.
- Pas d'accès direct à la base : passer par l'API ou le storage du plugin.
