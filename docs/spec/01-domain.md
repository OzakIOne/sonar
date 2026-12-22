# Sonar — modèle de domaine et contrat HTTP (source de vérité)

Ce document est **normatif**. `openapi.yaml`, le schéma SQL et la suite de conformité en dérivent. En cas de divergence, c'est ce document qui gagne jusqu'à correction.

## 1. Conventions

| Sujet | Règle |
| --- | --- |
| Base URL | `/api/v1`. Les routes hors `/api` : `/health`, `/openapi.json`. |
| IDs | UUIDv7 en texte minuscule avec tirets, opaques pour le client. Jamais d'entier auto-incrémenté exposé. |
| Dates | RFC 3339 UTC, suffixe `Z`, seconde près (`2026-11-27T18:00:00Z`). |
| Durées | Entiers **millisecondes**. |
| Tailles | Entiers octets. |
| Nombres | JSON `number`. Les positions de playlist sont des `number` (REAL). |
| Enveloppe | Pas d'enveloppe générique. Les listes répondent `{items, total, limit, offset}`. |
| Pagination | `?limit=` (défaut 50, max 200) et `?offset=` (défaut 0). `total` = total filtré. `limit > 200` → 422 `invalid_limit`. |
| Tri | `?sort=champ` croissant, `?sort=-champ` décroissant. Allowlist par endpoint ; 422 sinon. Défaut stable et documenté. |
| Erreurs | `application/problem+json` : `{type, title, status, detail, instance, code}`. `code` est stable et testé. |
| Auth | Cookie `sonar_session` (httpOnly, Secure en prod, SameSite=Lax). Mutations : header `X-Sonar-CSRF` = `csrfToken` renvoyé par `GET /auth/me`. Bootstrap : `POST /auth/setup` et `POST /auth/login` acceptent l'absence du header (aucun token n'existe encore) ; toute autre mutation sans header = 403 `csrf_missing`. |
| Autorisation | Rôle `owner` (tout) et `member` (bibliothèque en lecture, ses propres favoris/playlists/vues/scrobbles). Un seul `owner`, créé au setup ; les `member` sont créés, modifiés et supprimés par lui (ADR-0017). Les lectures d'administration (export global, jobs, imports, acquisitions, cache) sont réservées à l'`owner`. |
| Idempotence | `POST /acquisition/requests` et `POST /library/scan` acceptent `Idempotency-Key` ; même clé + même corps = même réponse pendant 24 h. |
| Concurrence | `PATCH` accepte `If-Unmodified-Since` optionnel ; conflit = 409 `stale_write`. |
| Rate limit | 429 `rate_limited` + `Retry-After`. |
| Version mineure | Ajout de champ et nouvel endpoint = compatible. Retrait/renommage = `/api/v2`. |

## 2. Ressources

### User

`id, username, displayName, role, createdAt, lastSeenAt, scrobbling: {lastfmConnected, listenbrainzConnected}`

### Artist

`id, name, sortName, mbid, imageId, trackCount, albumCount, addedAt`

### ArtistFollow

`artistId, followedAt, lidarr` : par compte, indépendant de Lidarr ([P9](features/P9-artist-follow.md)).

### Album

`id, title, sortTitle, year, releaseDate, releaseType (album|single|ep|compilation|soundtrack|live), mbid, coverId, trackCount, durationMs, addedAt, artists[]`

### Track

`id, title, albumId, albumTitle, artists[] (id, name, role), trackNo, discNo, durationMs, addedAt, releaseDate, isrc, mbid, path (absolu serveur), format (flac|m4a|mp3|opus|ogg|wav), bitRate, sampleRate, channels, sizeBytes, explicit, favorite, playCount, lastPlayedAt, tags[]`

`favorite` indique si le compte qui lit la piste l'a ajoutée à ses favoris. `PUT /api/v1/tracks/{trackId}/favorite` ajoute la relation, `DELETE` la retire (idempotents) : `204` ou `404 track_not_found`. Voir [P0](features/P0-track-favorites.md).

### Tag

`id, facet, slug, name, color, hidden, valueType (enum|number|date|text), parents[] (ids), aliases[], createdAt`

`facet` ∈ `genre, mood, contexte, energie, langue, epoque, version, bpm, custom`. `slug` unique par facette, `name` non unique (désambiguïsation par parent, ex. « Freddy (FNAF) »).

### Assertion

`{targetType: track|album|artist, targetId, tagId, value: string|number|date|null, source: manual|auto|import, confidence: 0..1, createdAt, updatedAt}`

Lecture d'une entité : `{tag, value, source, inherited: bool, via: {type, id} | null}`. `inherited=true` = vient de l'album ou de l'artiste, résolu à la requête.

### Playlist

`id, ownerId, name, description, mode (manual|auto|hybrid), rule (string DSL | null), frozen, coverId, itemCount, durationMs, createdAt, updatedAt, sortHint, folderId (Uuid | null)`

### PlaylistFolder

`id, ownerId, name, position (REAL), playlistCount, createdAt, updatedAt`

Un niveau ; le supprimer ramène ses playlists à la racine ([P9](features/P9-playlist-folders.md)).

### PlaylistItem

`trackId, position (REAL), origin (manual|pin|exclusion), addedAt, addedBy`

### SavedView

`id, ownerId, name, query (DSL), sort, createdAt, updatedAt`

### Job

`id, kind (scan|acquire|import|transcode|backfill), state (queued|running|succeeded|failed|canceled), progress (0..1), message, payload (JSON), result (JSON), createdAt, startedAt, finishedAt, errorCode`

### AcquisitionRequest

`id, requestedBy, provider (qobuz|deezer|youtube|local|lidarr), providerId, query, title, artist, album, status (queued|resolving|downloading|importing|done|failed|canceled), progress, jobId, trackId (si done), errorCode, createdAt, updatedAt`

### Play

`id, userId, trackId, playedAt, durationPlayedMs, source (web|pwa|api), scrobbled (bool)`

### ImportJob (kind=import)

`id, source (ytmusic), status, stats {playlists, tracks, resolved, skipped}, reportId`

### CacheEntry (éphémère, non exposé en écriture)

`id, provider, providerId, path, sizeBytes, lastAccessedAt, expiresAt`

## 3. Héritage et provenance

1. Les assertions existent sur trois types de cibles : `track`, `album`, `artist`.
2. À la lecture et à la requête, les tags effectifs d'une piste = assertions `track` **∪** assertions de son album **∪** assertions de ses artistes.
3. **Facettes scalaires** (`energie`, `bpm`, `version`, `langue`, `epoque`) : la source la plus spécifique gagne (piste > album > artiste). Une assertion de piste gagne toujours.
4. **Facettes multi-valuées** (`genre`, `mood`, `contexte`, `custom`) : union, chaque valeur garde sa provenance.
5. Les parents de tag **substituent en recherche** : chercher `genre:rap` trouve une piste taguée `rap-fr` si `rap-fr` a `rap` pour parent. La substitution est transitive et n'est jamais matérialisée sur la piste.
6. Les alias sont résolus à l'écriture **et** à la lecture des requêtes ; un alias n'est jamais stocké sur une piste.
7. Supprimer un tag supprime ses assertions (cascade) ; supprimer une assertion ne supprime jamais le tag.
8. Écriture cliente : `source` forcé à `manual`. `auto` et `import` sont réservés au serveur.

## 4. Requêtes (DSL)

### Grammaire

```
query     := orExpr
orExpr    := andExpr ( "OR" andExpr )*
andExpr   := unary ( "AND"? unary )*          # AND implicite
unary     := "-" unary | "(" orExpr ")" | predicate
predicate := field ":" value
           | field cmp value
cmp       := ">=" | "<=" | ">" | "<" | "="
value     := bare | quoted | range | relative
range     := value ".." value
relative  := "-" digits ("h"|"d"|"w"|"m"|"y")
bare      := 1*( ALPHA / DIGIT / "-" / "_" / "." / "/" )
quoted    := '"' *any '"'
```

### Champs

| Champ | Type | Remarque |
| --- | --- | --- |
| `genre`, `mood`, `contexte`, `custom` | tag multi | match par slug, nom ou alias ; parents substitués |
| `energie` | number 1–5 | comparable |
| `bpm` | number | comparable, ranges |
| `version` | enum | `original, remix, live, edit, sped-up, slowed, instrumental, acapella, extended` |
| `langue`, `epoque` | enum | `epoque` = décennie (`1990`) |
| `tag` | tag | n'importe quelle facette |
| `added`, `released`, `played` | date | absolu ISO ou relatif `-30d` |
| `playcount` | number | comparable |
| `special` | enum | `untagged, explicit, favorite, missing` |
| `title`, `artist`, `album` | texte | sous-chaîne insensible à la casse et aux accents |
| `isrc`, `mbid` | texte | exact |

### Sémantique

- AND implicite ; `OR` explicite ; `-` = négation ; parenthèses.
- Négation = **absence** d'assertion (piste, album et artiste confondus). Pas de « deny » en v1.
- Dates relatives : `-30d` = il y a 30 jours ou moins. `released>=2020` = année ≥ 2020.
- `special:untagged` = aucune assertion effective (héritage inclus).
- `special:favorite` = la piste est favorite du compte qui exécute la requête. Une règle de playlist s'évalue pour son propriétaire.
- `special:downloaded` est invalide. Les pistes téléchargées hors ligne sont propres au navigateur.
- Tri : `sort:added-` (défaut `sort:added-`), `sort:artist+`, `sort:bpm-`, `sort:playcount-`, `sort:random`. `limit:` 1–500, défaut 200.
- Toute requête invalide → 422 `invalid_query` avec `position`.
- `POST /query` exécute sans persister ; `POST /views` persiste une requête nommée.

## 5. Résolution d'une playlist

```
si mode = manual :
    items = playlist_items où origin = manual, ordonnés par position
si mode = auto :
    items = resolve(rule)                                  # ordre : tri de la règle
    items = items - exclusions
si mode = hybrid :
    auto  = resolve(rule)
    items = (auto - exclusions) ∪ pins, puis tri :
            pins d'abord dans leur ordre manuel, puis auto selon le tri de la règle
```

- `pin` et `exclusion` ne concernent que les modes `auto` et `hybrid` ; en `manual` ils sont refusés (422 `invalid_playlist_mode`).
- Une exclusion gagne toujours sur une règle **et** sur un pin (le pin est refusé si une exclusion existe : 409 `conflicting_item`).
- `freeze` : mode → `manual`, le contenu résolu est matérialisé en `manual` à la position courante. Irréversible sans recréer les items.
- `itemCount` et `durationMs` sont calculés, jamais écrits à la main.
- Une piste peut appartenir à N playlists. Pas de dédoublonnage inter-playlists.
- `rule` ne peut référencer que des champs de la §4 ; les tags déclencheurs automatiques par défaut sont `mood` et `contexte`, mais une règle manuelle peut utiliser n'importe quel champ.

## 6. Stream, transcodage, cache

- `GET /stream/{trackId}` : `200` ou `206` avec `Accept-Ranges: bytes`, `Content-Range`, `ETag` fort (hash du fichier + paramètres de transcode), `Cache-Control: private, max-age=0`.
- Paramètres : `?format=original|aac|opus` (défaut **serveur** = `original` ; les clients mobiles envoient explicitement `aac`), `?maxBitrate=64..320`. Un `format` inconnu → 422 `invalid_format`.
- `HEAD /stream/{trackId}` renvoie les mêmes en-têtes sans corps.
- Le transcode est à la volée, jamais bloquant pour la première octet < 3 s ; cache disque borné et LRU.
- `GET /download/{trackId}` : fichier original, `Content-Disposition: attachment`, pour l'offline.
- Non-possédé : `GET /stream/remote/{provider}/{providerId}` — le serveur remplit le cache éphémère puis streame. 409 `not_acquired` si le provider refuse ; 504 `provider_timeout`.
- Cache éphémère : LRU, plafond configurable (`SONAR_TRANSCODE_CACHE_BYTES`), purge à la demande (`DELETE /cache`).

### Minuteur de sommeil (client web)

- Un seul minuteur par lecteur : inactif, armé pour une échéance ou pour la prochaine fin naturelle d'une piste. Armer un mode remplace l'autre ; annuler laisse la lecture intacte.
- À échéance, le lecteur se met en pause sans vider la file ; en fin de piste, avant tout enchaînement ou répétition. Changer de piste ou s'y déplacer à la main ne le déclenche pas.
- L'état armé survit au rechargement. Une échéance dépassée est consommée au plus tôt. Ni restauration ni expiration ne lancent la lecture. Rien ne part au serveur.

### Transfert d'écoute (P4)

- Entre deux lecteurs du même compte, le destinataire n'obtient le contrôle qu'après confirmation d'arrêt de la source pour la demande en cours.
- Sans elle, il reste silencieux. Une confirmation tardive ou d'une ancienne version est sans effet.
- L'instantané final porte la file, l'entrée jouée et la position. Les réglages du lecteur restent locaux. Voir la [spec P4](features/P4-device-handoff.md).
- Un lecteur est connecté tant que son flux d'événements est ouvert, sur n'importe quel réseau. Sa présence et son titre, jamais persistés, ne sont visibles que du même compte.
- Un transfert direct part de l'un des deux lecteurs connectés. La source ne s'arrête qu'après réponse de la destination.

### Salon privé et fusion de goûts (P5)

- Un salon accueille deux comptes du même serveur après invitation et acceptation. Le serveur fixe l'ordre des pistes à venir. Les deux comptes peuvent modifier cette file par version ; seul l'hôte joue l'audio. Les droits de P4 restent inchangés.
- La fusion de goûts nécessite deux consentements séparés de l'adhésion au salon. Elle utilise les favoris disponibles, sans publier d'historique ou de favoris bruts. La révocation retire l'accès à un nouveau résultat. Voir la [spec P5](features/P5-social.md).

### Mix hebdomadaire (P6)

- `GET /api/v1/mixes/weekly` renvoie une sélection privée de 30 pistes au plus, à partir de l'historique du compte connecté et des tags effectifs de genre et d'humeur. La semaine commence le lundi à minuit UTC.
- Le résultat distingue un historique sans signal d'une bibliothèque sans candidat. Il ne contient pas l'historique, les chemins locaux ou les poids de classement. Consulter le mix n'écrit rien. Voir la [spec P6](features/P6-weekly-mix.md).

## 7. Acquisition

- Recherche distante : `GET /discover/search?q=&providers=qobuz,deezer,youtube&limit=`. Chaque résultat : `{provider, providerId, title, artist, album, durationMs, isrc, year, coverUrl, qualityHint}`.
- Demande : `POST /acquisition/requests` `{provider, providerId, query?}` → 202 `{requestId, jobId}`.
- Machine à états : `queued → resolving → downloading → importing → done`, échec terminal `failed` avec `errorCode` (`provider_unavailable, not_found, quality_rejected, duplicate, import_failed, canceled`). `canceled` possible depuis `queued|resolving|downloading`.
- Import : fichier → inbox → hardlink vers l'arbre géré → métadonnées → tags `import` → `trackId`. Dossier de bibliothèque : lu sur place, jamais écrit. Doublon (ISRC, MBID, hash audio) : `errorCode=duplicate`, `trackId` existant, 200 au lieu de 202.
- Pas d'acquisition automatique : aucun job sans `POST` explicite.
- Le serveur ne journalise jamais le contenu des fichiers ; uniquement provider/id/statut.

## 8. Jobs

`GET /jobs?state=&kind=&limit=&offset=`, `GET /jobs/{id}`. Polling accepté et testé.

## 9. Scrobble

- Le client envoie `POST /scrobbles {trackId, playedAt, durationPlayedMs, source}` quand une piste atteint le seuil **serveur** (50 % de la durée ou 4 min, au premier atteint).
- Le serveur refuse en 422 `below_threshold` si `durationPlayedMs` < seuil.
- Un `Play` est créé quoi qu'il arrive ; `scrobbled` passe à vrai après livraison Last.fm/ListenBrainz.
- Last.fm : `POST /lastfm/auth/start` → `{url}` ; `POST /lastfm/auth/finish {token}` → connecte l'utilisateur ; `DELETE /lastfm/connection`. La clé et le shared secret vivent côté serveur (env), jamais en base.
- ListenBrainz : token par utilisateur, stocké chiffré (clé serveur), `PATCH /settings/scrobbling`.
- Échec de livraison : retry exponentiel, 5 tentatives, `scrobbled=false` conservé, jamais perdu silencieusement.

## 10. Import YouTube Music

`POST /imports/ytmusic` (owner) `{headers?: object, takeoutPath?: string}` → 202 `{importId, jobId}`. Résolution : ISRC exact → MBID → titre+artiste+durée flou. Rien n'est acquis automatiquement. Rapport : `GET /imports/{id}` → `{stats, unresolved: [{title, artist, album, reason}]}`. Tags créés : `custom/legacy-ytmusic` et `custom/legacy-playlist-<slug>`.

## 11. Système

- `GET /health` → `{status: ok|degraded, version, db, ffmpeg, cacheBytes, libraryTracks}`. 503 si `degraded`.
- `GET /version` → `{version, commit, builtAt, contract: "v1"}`.
- `GET /openapi.json` → le contrat servi par le backend (doit être identique au fichier gelé).
- Premier démarrage : `GET /auth/status` → `{setupRequired: bool}` ; `POST /auth/setup {username, password}` n'est possible qu'une fois. Ensuite `setupRequired=false` et 409 `already_setup`.

## 12. Hors périmètre v1 (documenté pour ne pas le réinventer)

Partage public de playlists, federation, radio multi-utilisateurs temps réel, paroles, podcasts, CarPlay, OAuth/OIDC/passkeys, Postgres obligatoire, multi-tenant.

## 13. Amendements issus du contrat gelé (v1.0.0)

Ces précisions viennent de la rédaction du contrat. Elles le rendent cohérent avec le domaine ; elles n'ajoutent aucun pouvoir non décrit plus haut.

| # | Précision |
| --- | --- |
| 1 | `GET /auth/me` = `{user, csrfToken}`. `GET /auth/status` = `{setupRequired, authenticated, user?}`. Setup répond 201 + cookie, login 200 + cookie. |
| 2 | `GET /albums/{albumId}` renvoie `AlbumDetail` = album + pistes ordonnées. |
| 3 | `GET /library/stats` = `{tracks, albums, artists, tags, playlists, totalBytes, totalDurationMs, lastScanAt}`. |
| 4 | `POST /library/scan` accepte `{paths?, full?}` et `?wait=true` : 200 avec le Job terminal, 202 sinon. |
| 5 | `GET /search` renvoie une liste par type (pistes, albums, artistes, playlists) ; `limit`/`offset` s'appliquent par type. |
| 6 | `kind` de pochette ∈ `album, artist, playlist`. Image par défaut ; `Cover` JSON si `Accept: application/json`. |
| 7 | Doublon d'acquisition : 200 `{trackId, errorCode: "duplicate"}`. Demande acceptée : 202 `{requestId, jobId}`. |
| 8 | Playlist auto/hybride exige `rule` ; pins et exclusions refusés en mode manuel (422 `invalid_playlist_mode`) ; pin + exclusion sur la même piste = 409 `conflicting_item`. `freeze` vide `rule` ; geler une playlist déjà manuelle est idempotent (200). |
| 9 | `PlaylistResolveResult` = `{playlistId, mode, items, itemCount, durationMs}`. |
| 10 | `POST /query` renvoie la requête normalisée, le tri effectif et les filtres `special` reconnus. `limit:` va de 1 à 500, défaut 200. |
| 11 | `ImportReport` = ImportJob + `unresolved[]` (`{title, artist, album, reason}`). |
| 12 | `PATCH /settings/scrobbling` accepte `enabled` et `listenbrainzToken` (write-only, nullable) ; aucune réponse ne contient de token. |
| 13 | L'écriture de tags remplace uniquement les assertions `manual` de la cible. `POST /tags/bulk` renvoie `updated` = nombre de cibles traitées ; un rejeu identique ne change rien et renvoie le même compte. |
| 14 | `Problem` peut ajouter `errors[]` (détails par champ) et `position` (erreurs de requête DSL). |
| 15 | `releaseDate` est une date RFC 3339 complète (`YYYY-MM-DD`) ; les instants sont à la seconde avec `Z`. |
| 16 | Stream : `format` omis = `original` ; `If-None-Match` sur `ETag` → 304 ; `Range` insatisfiable → 416 avec `Content-Range: bytes */<total>`. |
| 17 | Cache : owner-only, filtre `provider` optionnel, `expiresAt` nullable. |
| 18 | `providerId` est opaque (pas un UUID) ; tous les ids internes sont des UUIDv7. |
| 19 | Chaque endpoint de liste a sa propre allowlist de tri ; tri inconnu → 422 `invalid_sort`. |
