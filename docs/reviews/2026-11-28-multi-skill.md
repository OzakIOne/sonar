# Review multi-skills — 2026-11-28

Six reviewers indépendants, quatre skills, un seul périmètre : les changements depuis le Lot A (`991f59fc..HEAD`) — MCP stdio/HTTP, plugins, accueil, pagination — plus une passe sécurité/Effect sur tout le backend.

| Reviewer | Modèle | Skill | Rôle |
| --- | --- | --- | --- |
| Standards | Claude Opus 5.5 | `code-review` (axe Standards) | normes du repo + smells Fowler |
| Spec | Gemini 4 Neon | `code-review` (axe Spec) | contrat/spécifications vs diff |
| Security | Claude Opus 5.5 | `security-review` | frontières de confiance, RBAC, chemins, secrets |
| Effect | Gemini 4 Neon | `effect-antislop` | règles Effect + observabilité/DI |
| Adversarial A | Claude Opus 5.5 | `interrogate` | correctness/concurrence |
| Adversarial B | DeepSeek V4.1 Flash | `interrogate` | bugs/design/tests |

Chaque finding a été confronté au code ; les affirmations live des reviewers sécurité et spec ont été vérifiées par lecture ou sonde locale. Aucun fichier n'a été modifié par les reviewers.

## Verdict

**Le socle reste bon, mais la nouvelle surface n'est pas prête à être exposée.** Le contrat est violé sur deux réponses (`PluginList.limit=0`, `PluginActionRequest.input=null`), un `member` peut modifier l'état partagé des plugins, l'export révèle les données de tous les comptes, les hooks bloquent le scrobble, et le MCP HTTP fuit des sessions. La pagination introduite en Lot B peut perdre ou dupliquer des pistes. L'observabilité reste au niveau décrit dans l'audit Effect : traces 0, métriques 0, logs non structurés.

## P0 — confirmés

1. **Actions de plugin sans RBAC** — `POST /plugins/:id/actions/:action` ne vérifie que `requireUser` ; le rôle est passé au plugin mais aucun manifeste ne déclare de rôle requis. Un `member` peut appeler `reset` de `listening-stats` et effacer l'état partagé (sonde reviewer : 200). `summary` expose le dernier `trackId` de tous les utilisateurs. Preuves : `plugin-routes.ts:49`, `host.ts:61-87`, `plugins/listening-stats/plugin.ts:50-53`.
2. **Export multi-utilisateur** — `GET /library/export` est accessible à tout utilisateur authentifié et `exportLibrary()` lit toutes les playlists/vues, avec usernames et chemins. Sonde reviewer : un `member` reçoit 200. Correctif : owner-only ou filtre `owner_id`. Preuves : `library-routes.ts:37`, `library/export.ts:182-204`.
3. **Hooks de plugin dans le chemin de requête** — `yield* plugins.emit(...)` dans `POST /scrobbles` et `POST /playlists/:id/resolve` ; un hook lent bloque la réponse, contrairement à `docs/plugins.md:71`. Les hooks s'exécutent en série, sans timeout. Preuves : `scrobble-routes.ts:73`, `playlist-routes.ts:306`.
4. **Écriture concurrente du storage plugin** — nom temporaire fixe `state.json.tmp` ; deux écritures simultanées se disputent le fichier et le second `rename` échoue (`ENOENT`) ; les hooks qui lisent-modifient-écrivent perdent des écoutes. Preuves : `plugins/loader.ts:72-77`, `plugins/listening-stats/plugin.ts:27-41`.
5. **Liste blanche d'actions contournée** — `if (declared.size > 0 && !declared.has(name))` : si `plugin.json` ne déclare aucune action, toutes les actions exportées par le module sont exposées, contrairement à `docs/plugins.md:33`. Preuve : `plugins/loader.ts:133`.
6. **Contrat des plugins violé** — `GET /plugins` renvoie `limit: 0` sans plugin alors que `List.limit` a un minimum de 1 ; le client envoie `input: null` alors que `PluginActionRequest.input` est un objet non nullable. Preuves : `plugin-routes.ts:35`, `api-client/src/index.ts:430`, `plugins_.$pluginId.tsx:48`.
7. **MCP read-only mensonger** — `SONAR_MCP_READ_ONLY=1` enregistre quand même les six outils d'écriture dans `tools/list` et ne les refuse qu'à l'exécution ; le README dit « n'expose que les outils de lecture ». Preuves : `apps/mcp/src/server.ts`, `apps/mcp/README.md:20`.
8. **MCP HTTP non borné** — map `sessions` sans TTL ni plafond, corps JSON illimité, aucun re-login quand la session sonar expire (401 définitif), pas de test du Bearer/des sessions dans le repo. Preuves : `apps/mcp/src/http.ts:36-74`, `api.ts:44`.
9. **Pagination non déterministe** — aucun tri SQL n'a de départage unique ; `ORDER BY ... LIMIT/OFFSET` peut répéter ou sauter des pistes entre deux pages ; `loadMore` n'a ni annulation ni gestion d'erreur, et un changement de tri pendant le chargement mélange ancien et nouveau tri. Preuves : `library/read.ts:148-163`, `apps/web/src/routes/library.tsx:58-73`.
10. **Tri artiste faux en multi-artistes** — `MIN(a.name)` sur tous les crédits ignore `position`/`role='primary'` ; un featuring alphabétiquement antérieur supplante l'artiste principal. Preuve : `library/read.ts:151-154`.

## P1 — confirmés

- **Plugin `listening-stats.lastTitle`** contient un UUID (`trackId`) au lieu d'un titre. `plugins/listening-stats/plugin.ts:34-37`.
- **`enabled` toujours `true`** dans la liste alors que les plugins désactivés ne sont jamais chargés ; l'UI ne peut jamais afficher « désactivé ». `host.ts`, `plugins.tsx`.
- **Navigation incomplète** : les réglages n'ont pas Accueil/Bibliothèque/Plugins ; la palette route « Bibliothèque » vers `/` au lieu de `/library` ; Plugins inatteignable sur mobile. `settings.tsx`, `command-palette.tsx:26`.
- **Accueil N+1** : 5 requêtes + 8 `library.track` + jusqu'à 6 requêtes mood = jusqu'à ~19 requêtes au chargement. `apps/web/src/routes/index.tsx:17-86`.
- **Tri artiste non testé** ; pagination non testée ; tri `artist` n'a pas changé le contrat (l'enum était déjà bon) mais aucun test de non-régression.
- **MCP HTTP token = session owner** ; pas de rate limit, pas de TTL, écoute loopback utile mais `SONAR_MCP_HTTP_HOST` peut exposer du clair.
- **Risque XSS pochette** : `Content-Type` pris du fichier, même origine, cookie CSRF lisible ; ajouter `nosniff`/CSP et n'accepter que `image/jpeg|png|webp`. `media-routes.ts`, `scan.ts:237`.
- **Corps de requête non borné** côté serveur et MCP (DoS mémoire) ; Caddy sans `max_size`.
- **Rate limit login derrière Caddy** : clé `remoteAddress:username` = IP Caddy pour tous → blocage global possible ; table `attempts` non purgée. `auth/service.ts:164`.
- **Setup TOCTOU** : `countUsers` puis insert non sérialisés → deux owners possibles. `auth/service.ts:114-122`.
- **`/health` non authentifié** exécute ffmpeg et parcourt le cache à chaque appel.
- **Imports/jobs visibles par les members** (pas de scoping utilisateur).
- **Standards** : handlers HTTP portent de la logique (émission de hooks) ; `loader.ts` valide à la main au lieu de Schema ; `as` dans MCP/loader/UI ; chaînes UI en dur hors i18n ; ADR et glossaire absents pour plugins/MCP ; dépendances MCP/zod non justifiées ; 1 warning lint (`types.ts:43`) ; commits mélangés.

## Effect / observabilité

- **Antislop 6,5/10** : `throw` dans `Effect.gen` (`query.ts`) masqué par `catchDefect` ; `Effect.promise` faillible (`system-routes.ts:163`) ; boucles séquentielles (`delivery`, `scan`, `ytmusic`) ; `JSON.parse` externes non Schema ; erreurs non taggées.
- **Observabilité 2,5/10** : 0 span, 0 métrique, un seul `logError`, `disableLogger`, pas de request-id ; **5 connexions SQLite** (app + 4 workers) ; pas de `Config`, pas de `HttpClient`, pas de Scope/retry/timeout/Queue.

## Faux positifs / nuances

- « Un hook synchrone fait crasher `emit` » : **faux**, `async () => hook(...)` enveloppe le retour `void` dans une Promise.
- « `newPassword` vide accepté » : **faux** au dernier test live (422 `invalid_body`).
- « `resolve` est un GET » : c'est un POST.
- La sonde sécurité n'a trouvé **aucun Critical** (injection SQL, CORS, secrets, SSRF : OK) ; les P0 ci-dessus sont des autorisations/contrats/robustesse, pas des injections.

## Plan de correction

**P0 immédiat (sécurité/contrat/données)**
1. Rôles par action dans `plugin.json` (`roles: ["owner"]` par défaut), vérifiés par l'hôte ; stockage par utilisateur ou owner-only.
2. Export owner-only.
3. `emit` détaché + timeout, hooks sérialisés par plugin ; storage avec tmp unique et mutex.
4. Whitelist stricte (`actions` vide = aucune action), manifest validé par Schema.
5. `GET /plugins` : `limit = max(1, items.length)` ou pagination réelle ; client `input` omis/`{}` si null.
6. MCP read-only : ne pas enregistrer les outils d'écriture ; TTL/plafond sessions, limite de corps, re-login sur 401.
7. Pagination : tie-breaker `t.id` sur tous les tris, génération/abort côté client, test à deux pages.
8. Tri artiste : artiste principal (`position`/`role`) + test.

**P1 ensuite** : navigation/palette, N+1 accueil (batch ou endpoint home), tests plugins/MCP, headers pochette, body size, rate limit, setup transactionnel.

**P2** : observabilité Effect (runtime unique, Config, OTel, métriques), ADR plugin/MCP, i18n, dépendances.
