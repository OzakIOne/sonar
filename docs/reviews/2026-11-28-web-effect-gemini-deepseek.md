# Review web + Effect — Gemini 4 Neon et DeepSeek V4.1 Flash

Deux modèles, quatre reviewers (aucun Opus), skills explicites. Périmètre : `apps/web`, `packages/api-client`, `packages/i18n` pour le web ; `apps/server-effect` + `apps/mcp` + `plugins/` pour Effect. Les claims critiques ont été relus dans le code ; les faux positifs sont listés à la fin.

| Reviewer | Modèle | Skills |
| --- | --- | --- |
| Web A | Gemini 4 Neon | `typescript-best-practices`, `code-review`, `security-review` |
| Web B | DeepSeek V4.1 Flash | `typescript-best-practices`, `security-review`, rubric `interrogate` |
| Effect A | Gemini 4 Neon | `effect-antislop`, `typescript-best-practices`, `security-review` |
| Effect B | DeepSeek V4.1 Flash | `effect-antislop`, rubric `interrogate` |

## Verdict

**Le socle compile et les tests passent, mais l'application web n'est pas prête pour un usage quotidien, et le backend n'utilise pas le plein potentiel d'Effect.** Les deux modèles convergent sur les mêmes bugs de fond : absence de garde anti-course côté client, état du lecteur mal modélisé, cache du service worker trop large, et côté serveur des actions de plugin sans RBAC, des hooks bloquants et un runtime Effect dupliqué.

Scores moyens : **web 5/10**, **DI 4/10**, **erreurs 5/10**, **robustesse 3/10**, **observabilité 1,5/10**.

## P0 — web (confirmés)

1. **Écrasement de tags entre pistes d'un album** — `albums_.$albumId.tsx:103-110` utilise `<Show when={taggedTrack()}>` non `keyed`, et `TagEditor` ne charge qu'en `onMount`. Cliquer « Tags » sur la piste B garde les tags de A ; « Enregistrer » applique les assertions de A à B. La bibliothèque a été corrigée (`<Show keyed>`), l'album non. Preuve : le composant enfant n'est pas remonté quand l'accesseur change.
2. **Le lecteur redémarre quand on modifie la file** — `player.ts:12` expose `current` comme fonction lisant `queue()` et `index()` ; `player-bar.tsx:57` en dépend via `createEffect`. `enqueue()`/`removeAt()` changent `queue()` → l'effet se relance, `audio.pause()` + source rechargée à 0, même si la piste courante n'a pas changé. Correctif : dériver une clé stable (`trackId`) ou mémoïser la piste.
3. **`removeAt` désynchronise position/scrobble** — `player.ts:28-38` modifie `index` puis compare `position === index()` ; retirer la piste courante à l'index 2 passe à 1 et la condition échoue → `position`/`scrobbled` restent ceux de l'ancienne piste. `clearQueue` ne remet pas `playing` à false ; `durationMs === 0` déclenche un scrobble immédiat.
4. **Recherche/pagination « dernier arrivé gagne »** — `library.tsx:42-74` : debounce uniquement le timer, pas la requête ; `loadMore` concatène une page calculée sur un ancien filtre si l'utilisateur change de tri/recherche entre-temps. Pas de `catch` sur `loadMore`. Même course dans `command-palette.tsx`.
5. **Service worker trop large** — `build-sw.mjs:79-89` : le handler non-navigate met en cache **toute** réponse `ok`, sans restreindre aux `/assets/` ni vérifier `type/redirected` ; `caches.match` pioche dans `sonar-offline-v1` ; `/mobile-preview.html` est précaché. Risque de contenu personnalisé partagé et de JS périmé.
6. **Proxy dev SSRF et redirect Last.fm** — `vite.config.ts:19` résout `/sonar-api//evil.test/x` vers une autre origine ; `settings.tsx:63` passe l'URL Last.fm à `window.location.assign` sans vérifier `https:`.

## P0 — backend (confirmés)

1. **Actions de plugin sans RBAC** — `plugin-routes.ts` ne vérifie que la session ; `host.ts` transmet `role` mais ne l'applique pas ; un `member` peut appeler `reset` de `listening-stats` et effacer l'état partagé. Aucun manifeste ne déclare de rôle requis.
2. **Export multi-utilisateur** — `GET /library/export` est accessible à tout utilisateur ; `exportLibrary()` lit playlists et vues de tous les comptes, avec usernames et chemins.
3. **Hooks bloquants** — `scrobble-routes.ts:73` et `playlist-routes.ts:306` font `yield* plugins.emit(...)` dans la requête ; un hook lent bloque le scrobble/la résolution, sans timeout ni fork.
4. **Storage plugin en course** — `loader.ts:72-77` : tmp fixe `state.json.tmp` + read-modify-write non sérialisé ; deux écritures concurrentes perdent des incréments ou échouent sur `rename`.
5. **Whitelist d'actions contournée** — `loader.ts:133` : `declared.size > 0 && …` ; un manifeste sans actions expose **toutes** les actions du module.
6. **Contrat plugins violé** — `GET /plugins` renvoie `limit: 0` (minimum 1) sans plugin ; client/UI envoient `input: null` alors que `PluginActionRequest.input` est un objet non nullable.
7. **MCP read-only mensonger** — `SONAR_MCP_READ_ONLY=1` enregistre quand même les six outils d'écriture ; le README dit « n'expose que les outils de lecture ».
8. **MCP HTTP non borné** — corps JSON illimité, `sessions` sans TTL ni plafond, aucun re-login sur 401 ; pas de test du Bearer/404/session.
9. **5 connexions SQLite / runtime dupliqué** — 4 routes reconstruisent `databaseLayer` dans `forkDetach` + `main.ts` ouvre une connexion séparée pour les migrations ; `busy_timeout` absent dans `db/database.ts`.
10. **Defects masqués** — `system-routes.ts:163` `Effect.result(Effect.promise(readFile))` transforme `ENOENT` en defect non capté (500) ; `query.ts:480-565` `throw` dans `Effect.gen` rattrapé par un `catchDefect` trop large qui transforme aussi les vrais bugs en 422.

## P1 — web

- Accueil : 4 vagues séquentielles, jusqu'à ~21 requêtes (`index.tsx:17-87`).
- `HeadContent` : faux positif (TanStack Start le hoiste depuis `<body>` ; l'exemple officiel fait pareil).
- `/library` lit `window.location.search` au lieu de `Route.useSearch` → double fetch et navigations search cassées.
- Palette : « Bibliothèque » pointe encore `/` (devenu Accueil) ; hints `g *` non implémentés.
- Réglages : `Albums` et `Plugins` absents de la navigation mobile.
- Mobile 390 px : `.player` sticky passe sous `.tabs` ; `.tile-play` invisible sans hover.
- Offline : pas de bouton « Lire » sur `/offline`, `offline.list()` ne vérifie pas la présence réelle dans le cache, `DownloadButton` lit `localStorage` au rendu et avale les erreurs.
- Boucles de polling (`discover`, `imports`) non annulables au démontage ; erreurs avalées (`catch {}`).
- Parent de tag / alias : actions rapides peuvent écraser un snapshot antérieur ; alias vide désélectionne le tag avec « Enregistré. ».
- API client : pas de schéma runtime au boundary, segments d'URL non encodés (sauf alias), `playlists.update` en `Record<string, unknown>`, `csrfToken ?? cookie` privilégie un jeton mémoire potentiellement obsolète.
- Tests : un seul test unitaire front (`player.test.ts`), e2e heureux ; aucun test du TagEditor multi-pistes, du tri artiste, du load-more, de la purge Cache API.

## P1 — Effect / backend

- Aucun `Effect.fn`/`withSpan`/`Metric`/OTel/request-id ; un seul `logError`, 17 écritures `process.std*`.
- `Config` absent (48 `process.env`), `HttpClient` non injecté, `fetch` sans timeout/retry ; URL Last.fm codée en dur dans `scrobble/service.ts`.
- Transactions manquantes : `createTag`, `replaceParents`, `bulkTag`, `setMissing` hors transaction.
- ffmpeg : pas d'`acquireRelease`, temp `.tmp-*` non nettoyés en échec, ffprobe sans timeout.
- `busy_timeout`/WAL par connexion absents ; `attempts` login non purgé.
- `Effect.promise` faillible (`system-routes.ts`), `throw` dans `query.ts`, parsing externe manuel (`loader`, `providers`, `ytmusic`), `as`/DTO dupliqués.
- Tests manquants : plugin RBAC/hooks/storage concurrent, MCP HTTP Bearer/sessions, pagination/tri, contrat `PluginActionRequest`.

## Faux positifs écartés

- `<HeadContent />` dans `<body>` : **faux**, TanStack Start le hoiste et l'exemple officiel fait pareil.
- « Un hook synchrone fait crasher `emit` » : **faux**, `async () => hook(...)` enveloppe le retour.
- « `newPassword` vide accepté » : **faux**, 422 `invalid_body` vérifié en live.
- « `resolve` est un GET » : c'est un POST.

## Correctifs prioritaires

1. **Web correctness** : TagEditor keyed + `createEffect` sur la cible ; clé de piste stable dans `PlayerBar` ; `removeAt`/`clearQueue`/duration 0 ; SW limité aux assets et au cache shell ; génération/abort dans recherche, pagination et palette.
2. **Plugin/MCP sécurité** : `roles` par action + `requireOwner` par défaut ; whitelist stricte ; storage `Semaphore` + tmp unique ; `emit` détaché avec timeout ; export owner-only ; read-only qui ne **enregistre** pas les outils write ; TTL/plafond sessions et limite de corps ; re-login 401.
3. **Contrat** : `limit = max(1, items.length)`, `input` omis/`{}` ou nullable ; valider `pluginId`/`action` avec le pattern du contrat.
4. **Runtime Effect** : un seul `AppLive` (SQLite/config/FS/HttpClient), `busy_timeout`, workers via Queue/worker supervisé, Config, spans/métriques/logs.
5. **Pagination/tri** : tie-breaker `t.id`, test deux pages, tri par artiste principal (`position`/`role`) + test.
