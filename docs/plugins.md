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

La réponse est `{ "ok": true, "result": ... }`. Session de propriétaire et CSRF obligatoires, erreurs du plugin → `500 plugin_error`. Les actions sont exécutées **en série** dans la requête : garde-les rapides, ou délègue à un job.

### Hooks

| Événement | Payload | Déclenché |
| --- | --- | --- |
| `play.recorded` | `{ playId, trackId, userId, playedAt, durationPlayedMs, source }` | après un scrobble au-dessus du seuil |
| `playlist.resolved` | `{ playlistId, itemCount, userId }` | après une résolution de playlist |

Un hook qui lève une erreur est journalisé et n'interrompt pas la requête.

### Contexte

- `userId`, `username`, `role` (actions) ;
- `storage.read()` / `storage.write(value)` : JSON persistant dans `${SONAR_DATA_DIR}/plugins/<id>/state.json` ;
- `log(message)`.

Pas d'accès direct aux services Effect en v1 ; un plugin peut appeler l'API HTTP sonar s'il a besoin de plus.

## Interface web

Deux niveaux :

1. **Générique** : `/plugins` liste les plugins, `/plugins/<id>` permet d'exécuter n'importe quelle action avec un input JSON. Aucun build client n'est nécessaire pour les plugins serveur.
2. **Page dédiée (build-time)** : ajoute un composant Solid dans `apps/web/src/plugins/` puis déclare-le dans `apps/web/src/plugins/registry.tsx` :

```tsx
export const clientPlugins = [
  { id: "listening-stats", title: "Listening stats", component: ListeningStatsPage },
];
```

La page `/plugins/<id>` rend le composant s'il existe, sinon le panneau générique. Le chargement dynamique de pages client à l'exécution (module federation) n'est pas dans la v1.

## Exemple fourni

`plugins/listening-stats/` : hook `play.recorded` + actions `summary` et `reset`. Visible dans `/plugins` dès que le serveur tourne avec `SONAR_PLUGINS_DIR=./plugins`.

## Sécurité et limites

- Code de confiance, pas de sandbox ; ne charge que des plugins locaux relus.
- Le serveur réserve les actions aux propriétaires et exige un jeton CSRF. Les membres peuvent voir le catalogue des plugins mais ne peuvent pas exécuter leurs actions ni lire leur état partagé par ce biais.
- Les plugins ne peuvent pas déclarer de routes HTTP arbitraires : uniquement des actions nommées.
- Pas de rechargement à chaud : redémarre le serveur après modification.
- Pas d'accès direct à la base : passer par l'API ou le storage du plugin.
