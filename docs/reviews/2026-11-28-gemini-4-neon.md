# Review du projet par Gemini 4 Neon — 2026-11-28

> **Corrections appliquées** : Lot A corrigé et couvert — voir [docs/tickets/lot-a.md](../tickets/lot-a.md).

Deux reviewers indépendants, même modèle (Gemini 4 Neon via Antigravity), périmètres séparés : backend/contrat/sécurité et client/PWA/UX. Chaque finding a été confronté au code et, pour les plus graves, reproduit sur une instance réelle (fixtures, base neuve). Ce document ne reprend que ce qui est **vérifié** ou explicitement marqué « à vérifier ».

## Verdict

Architecture contrat-d’abord solide et socle fonctionnel réel, mais **le backend n’est pas prêt pour une instance multi-utilisateur ou exposée** (RBAC absent, lecture de chemin serveur, défauts de sécurité), et **le client a des bugs de correction/état** (cache hors-ligne effacé, éditeur de tags qui corrompt, lecteur). La conformance actuelle valide les chemins heureux : elle ne protège pas contre ces classes de bugs.

## P0 — confirmés

| # | Problème | Preuve | Vérification |
| --- | --- | --- | --- |
| 1 | **RBAC absent** : 15 endpoints « Owner only » au contrat, seuls `GET /users` et `POST /imports/ytmusic` vérifient le rôle. Tout `member` peut modifier/supprimer tags et assertions, lancer des scans, purger le cache, annuler les acquisitions d’autrui, exporter toutes les playlists/vues. | `grep -c "Owner only" contract` = 15 ; `role !== "owner"` présent dans 2 fichiers ; `library/export.ts` lit toutes les playlists sans filtre. | Confirmé par code |
| 2 | **Lecture arbitraire de fichiers** via `takeoutPath` : chemin fourni par le client passé tel quel à `readFile`. | `import-routes.ts:67-73`, `ytmusic.ts:135` | Confirmé par code |
| 3 | **Path traversal via métadonnées** : `sanitizeSegment` retire `/\:*?"<>|` mais garde `..` ; un tag `albumArtist: ".."` sort de `libraryDir`. | `paths.ts:8-13,28-33` | Confirmé par code |
| 4 | **Secret par défaut en production** : `SONAR_SECRET ?? "dev-secret-change-me"` et `compose.yaml: ${SONAR_SECRET:-change-me}` ; cette graine sert à AES-GCM (tokens) et au HMAC CSRF. | `server-config.ts:32`, `compose.yaml:7` | Confirmé par code |
| 5 | **Signature Last.fm invalide** : `format=json` est inclus dans les paramètres signés ; la spec Last.fm l’exclut du `api_sig`. Le test de livraison signe de la même façon fausse, donc il passe. | `delivery.ts:53-65`, test `scrobble-delivery.test.ts:228` | Confirmé par lecture (à valider contre l’API réelle) |
| 6 | **Scan : fichier remplacé non réécrit** : cible = `previous.path`, puis `if (!(fs.exists(target))) linkOrCopy(...)` ; un fichier remplacé au même chemin garde l’ancien audio dans l’arbre géré alors que la DB enregistre le nouveau hash/durée. | `scan.ts:245-269` | Confirmé par code |
| 7 | **Service worker efface le cache hors-ligne** : `activate` supprime **tous** les caches sauf la version courante, y compris `sonar-offline-v1` ; le localStorage garde les pistes marquées ✓. | `build-sw.mjs:34-41`, `offline.ts:4` | Confirmé par code |
| 8 | **Corruption de tags entre pistes** : `TagEditor` charge une seule fois dans `onMount` ; `<Show when={taggedTrack()}>` sans `keyed` réutilise l’instance. Enregistrer sur la piste B écrit les tags de A. | `tag-editor.tsx:10-40`, `index.tsx:236-240` | Confirmé par code |
| 9 | **Fuites de listeners clavier** : `onCleanup` enregistré après `await` dans `onMount(async)` n’a plus d’owner ; chaque visite de `/`, `/albums`, `/artists` empile un listener permanent. | `index.tsx:63-98`, `albums.tsx:17-42`, `artists.tsx:17-43` | Confirmé par sémantique Solid |
| 10 | **404 exclusion** : `POST /playlists/:id/items {origin:"exclusion"}` insère la ligne puis `getResolved()` filtre les exclusions → `find` échoue → 404 `playlist_not_found` alors que la donnée est écrite. | `repositories/playlists.ts:395-402`, reproduit : `status=404` après insertion | **Reproduit en live** |
| 11 | **500 sur entrées ordinaires** : `throw new QueryError` dans `Effect.gen` → defect → 500 corps vide ; allowlist de tri `table[key]` accepte `toString` (prototype) → 500 ; `?q=!!!` → FTS5 `MATCH ''` → 500. | `query.ts:186…`, `read.ts:179-186`, `read.ts:163-171` | **Reproduit en live** : `bpm>abc` 500 (0 octet), `sort=toString` 500, `q=!!!` 500 |
| 12 | **Précédence album > artiste absente** : `applyPrecedence` ne supprime les scalaires hérités que si une assertion directe piste existe ; sinon album **et** artistes sont tous retournés. | `tags.ts:364-374`, `01-domain.md:92` | Confirmé par code |
| 13 | **Pochette MediaSession en 404** : le lecteur envoie `track.albumId` à `/cover/album/:coverId`, qui attend l’id d’un blob. | `player-bar.tsx:69`, `media-routes.ts:137-153` | Confirmé par code |
| 14 | **Espace détourné** : le handler clavier n’exclut que `input`/`textarea` ; sur un bouton ou `select` focalisé, `preventDefault()` + toggle lecture. | `player-bar.tsx:38-47` | Confirmé par code |
| 15 | **Pas de parcours de setup** : `setupRequired` n’est jamais lu par l’UI ; impossible de créer le premier compte depuis le navigateur. Le callback Last.fm (`?token=`) n’est pas géré non plus. | `login.tsx`, `settings.tsx`, aucun `auth.setup`/`lastfmFinish` dans `apps/web/src` | Confirmé par grep |

## P1 — confirmés (échantillon)

| # | Problème | Preuve |
| --- | --- | --- |
| 16 | `DELETE /cache` renvoie `{cleared:true}` au lieu de `CachePurgeResult {purged,freedBytes}` ; ignore `?provider=`. | `acquisition/service.ts:274` vs contrat |
| 17 | `GET /playlists?sort=itemCount` → `422 invalid_sort` malgré l’enum OpenAPI (reproduit). | live + `playlists.ts:195-219` |
| 18 | `PATCH /auth/me` n’invalide pas les autres sessions au changement de mot de passe ; `POST /setup` n’est pas sérialisé (course possible). | `auth/service.ts:114-129,216-230` |
| 19 | `GET /tracks?sort=artist` trie par titre ; `search.tags` toujours vide ; `/auth/me` renvoie un état de scrobble codé en dur. | `read.ts:149-150,543`, `auth/service.ts:30` |
| 20 | `Idempotency-Key` ignoré sur `/library/scan`, non vérifié (hash/corps/fenêtre 24 h) sur `/acquisition/requests`, course TOCTOU. | `jobs-routes.ts:83-127`, `acquisition-routes.ts:103-112` |
| 21 | Acquisition : une demande annulée peut repasser `done` (pas de `WHERE status != 'canceled'`) ; `cancel` accepte `importing` au lieu de `409`. | `acquisition/service.ts:115-119,166-205` |
| 22 | Outbox scrobble : pas de worker périodique (retry seulement au prochain scrobble), backoff fixe, `scrobbled=1` dès un seul service OK. | `delivery.ts`, `repositories/scrobbles.ts:250-281` |
| 23 | Transcode : nom de cache sans `contentHash` (ancien audio servi après modification), pas de dédoublonnage des ffmpeg en vol, `.tmp-*` non nettoyés. | `media/service.ts:54-137` |
| 24 | `storeCover` : `INSERT OR IGNORE` sur `blobs.sha256` puis `setAlbumCover` avec le nouvel id → violation FK quand deux albums partagent la même pochette. | `media/service.ts:155-163`, `repositories/media.ts:46-58` |
| 25 | Pas de pagination côté client : bibliothèque plafonnée à 50, albums/artistes/tags/playlists à 200, requête à 100, aucune indication de troncature. | `index.tsx:49`, `albums.tsx:19`, `tags.tsx:31`, etc. |
| 26 | Le lecteur ne révoque jamais les `blob:` URL ; course A→B possible ; `clearQueue` laisse l’audio jouer sans UI ; scrobble possible sur la nouvelle piste à l’ancienne position. | `offline.ts:68-74`, `player-bar.tsx:55-80`, `player.ts:28-40` |
| 27 | L’aperçu du panneau règle résout l’ancienne règle persistée, pas le brouillon ; l’enregistrement ne rafraîchit pas la page playlist ; message de succès affiché en style erreur. | `rule-editor.tsx:47-73,155-166` |
| 28 | Routes détail : changement de paramètre (`/albums/A` → `/albums/B`) ne recharge pas (fetch dans `onMount`). | `albums_.$albumId.tsx:21-29` |
| 29 | CSRF : le client ne lit jamais le cookie `sonar_csrf` ; si `bootstrapSession` échoue une fois, l’échec est mémorisé et toute mutation répond `403`. | `api-client/src/index.ts:98-123`, `session.ts:10-36` |
| 30 | Palette ⌘K : pas de `role="dialog"`/focus trap/restauration de focus, hints `g l` non implémentés, pas d’annulation des recherches. | `command-palette.tsx` |

## Non confirmé / faux positif

- **« PATCH /auth/me avec newPassword vide → 200 »** : le test live renvoie **422 `invalid_body`** (le schéma rejette les mots de passe trop courts). Non confirmé.
- **« La conformance est globalement factice »** : exagéré. Elle valide le contrat servi, 27 scénarios réels et 26 schémas ; elle a des angles morts réels (RBAC, exclusion, erreurs 500, `Problem.position`, `ajv-formats`, rate-limit, concurrence), listés ci-dessous.
- **Dockerfile sans `packages/api-client`** : le build serveur ne l’utilise pas ; le client a son propre Dockerfile qui les copie. À revérifier si le packaging change.

## Angles morts de la conformance (confirmés)

1. Un seul compte `owner` : aucun test RBAC/multi-utilisateur alors que 15 endpoints l’exigent.
2. Aucun test d’exclusion valide (aurait attrapé le 404), ni `PATCH`/`DELETE` d’items, ni playlists gelées.
3. Aucun test des entrées invalides qui provoquent les 500 (`bpm>abc`, `sort=toString`, `q=!!!`), ni `Problem.position`.
4. `ajv-formats` absent : `format: uuid/date-time` non vérifiés ; `validateResponse` renvoie « non vérifié » (succès silencieux) si l’operationId/statut est introuvable.
5. Pas de test rate-limit + `Retry-After`, ni expiration/révocation de session, ni attributs de cookie.
6. Pas de test `DELETE /cache` (aurait attrapé le schéma `{cleared}`), ni cancel d’acquisition, ni idempotence avec corps différent.
7. Pas de précédence à trois niveaux (aurait attrapé album > artiste), ni `GET /tags/:id/tracks` sur un parent, ni `POST /tags/bulk`.

## Plan de correction proposé

**Lot A — sécurité et intégrité (avant toute exposition)** : RBAC central (`requireOwner` sur les 15 endpoints), confinement `realpath` de `takeoutPath`, rejet de `.`/`..` + vérification `resolve(target).startsWith(libraryDir)`, refus de démarrer sans `SONAR_SECRET` fort, correction signature Last.fm, réécriture du lien au scan (comparer dev/ino), cache SW qui ne supprime que les caches de shell.

**Lot B — bugs fonctionnels** : réponse d’exclusion construite depuis la ligne insérée, `Effect.fail(new QueryError)` partout + capture des defects dans `respond`, allowlists via `Object.hasOwn`/`Map`, FTS vide → liste vide, précédence scalaire à 3 niveaux, `storeCover` réutilisant le blob par sha, `TagEditor` réactif (`createEffect` sur la cible), listeners clavier synchrones, lecteur (pause sur file vide, révocation blob, jeton de génération, scrobble sur piste active), `coverId` pour MediaSession, setup + callback Last.fm.

**Lot C — contrat et conformance** : `DELETE /cache` au schéma, `PlaylistSort`, `sort=artist`, `search.tags`, `Problem.position`, `If-Unmodified-Since`, `ajv-formats`, tests RBAC/erreurs/concurrence, `expectSchema` sur tous les endpoints.

**Lot D — robustesse** : pagination client, polling annulable, idempotence unifiée, worker outbox, cache transcode par hash + ffmpeg dédoublonné, cache média borné, Docker non-root, versions figées.

## Questions restées ouvertes

1. Mono-utilisateur strict en v1 (et on retire `member` du contrat) ou RBAC complet avant exposition ?
2. `takeoutPath` serveur (confiner) ou upload HTTP (supprimer la surface) ?
3. Vérité DSL : `sort:added-`/`sort:random` (spec domaine) vs `sort:-addedAt` (implémentation) ?
4. Transcode : premier octet après ffmpeg complet assumé, ou streaming à la volée exigé par la spec ?
5. Renforcer la conformance **avant** l’arène B, pour que les deux backends ne divergent pas sur ces angles morts ?
