# S1 — Socle bibliothèque, API, auth, stream

Statut : livré, voir [S1](../../tickets/S1.md).

## Objectif

Une bibliothèque réelle indexée, servie par une API conforme, lisible et streamable, avec un stream mesuré. Aucune UI de curation, aucune acquisition : S1 prouve que la plomberie est juste et que la conformité sait la mesurer.

## User stories

| # | Story | Critère observable |
| --- | --- | --- |
| US1 | En tant qu'utilisateur, je vois mes artistes, albums et pistes paginés et triés | `GET /artists`, `/albums`, `/tracks` répondent vite, totaux cohérents |
| US2 | Je me connecte après un setup unique | setup, login, cookie, CSRF, logout |
| US3 | Je cherche une piste par titre, artiste ou album, sans accents et sans casse | `GET /search` trouve `Nuit Blanche` avec `nuit blanche` |
| US4 | J'écoute une piste avec seek, sur desktop | `Range` → 206, `ETag`, reprise exacte |
| US5 | J'écoute sur mon téléphone via Tailscale | lecture continue, reprise après coupure réseau |
| US6 | Je télécharge une piste pour l'offline | `GET /download/{id}` avec `Content-Disposition` |
| US7 | Je vois les métadonnées et pochettes correctes | artistes multiples, année, piste, pochette servie |
| US8 | Je lance un scan et je vois sa progression | job `scan`, progression monotone, état terminal |
| US9 | Je vérifie que le serveur va bien | `/health` expose version, DB, ffmpeg, cache |

## Périmètre

- Import par hardlink depuis `SONAR_INBOX_DIR` vers l'arbre géré, métadonnées `ffprobe`, hash de contenu, dédoublonnage par ISRC/MBID/hash.
- Scan complet et incrémental (mtime + taille), suppression des pistes disparues, jamais de suppression de fichier.
- Schéma SQL complet (toutes les tables), seed des 9 facettes, migrations versionnées.
- Auth maison (setup, login, logout, session, CSRF), un utilisateur `owner`.
- Endpoints bibliothèque, recherche plein texte FTS5, pochettes, stream original + transcodage AAC/Opus avec cache LRU, download.
- Jobs (scan), `/health`, `/version`, `/openapi.json` identique au contrat.
- Suite de conformité : fixtures, runner, groupes `contrat`, `auth`, `bibliothèque`, `recherche`, `stream`, `jobs`, `erreurs`.

## Hors périmètre

Tags et playlists (S3), UI de curation (S2/S3), acquisition et stream distant (S4), scrobble et import YouTube Music (S5), multi-utilisateur actif, Postgres.

## Flux

1. Démarrage sans utilisateur : `GET /auth/status` → `setupRequired: true`.
2. `POST /auth/setup` crée l'owner, le connecte, renvoie `csrfToken`.
3. `POST /library/scan` crée un job ; les fichiers de l'inbox sont hardlinkés, analysés, indexés.
4. `GET /tracks?sort=-added` remplit la vue.
5. `GET /stream/{id}` renvoie 206 sur `Range`, `ETag` stable.
6. Une piste disparue du disque est marquée absente au scan suivant, jamais supprimée de la base sans confirmation explicite (`special:missing`).

## Contraintes techniques

- SQLite WAL, `foreign_keys=ON`, un fichier par instance.
- Un seul writer par instance : les jobs d'écriture passent par une file séquentielle.
- ffmpeg/ffprobe en sous-processus, timeout, `-nostdin`, chemins non interprétés par un shell.
- Transcode : cache disque borné, LRU, `ETag` = hash(fichier, format, bitrate, version ffmpeg).
- Hash de contenu : BLAKE3 ou SHA-256 tronqué, calculé au scan, pas à chaque stream.
- Aucun chemin absolu exposé autrement que dans `Track.path`, et seulement pour l'owner.

## Cibles de performance

| Mesure | Cible |
| --- | --- |
| Premier octet audio | < 300 ms en local, < 3 s via Tailscale |
| `GET /tracks?limit=50` | p95 < 50 ms sur 10k pistes |
| Scan 10k pistes | < 60 s à froid, < 10 s à chaud |
| RAM au repos | < 200 Mo |

## Erreurs attendues

`unauthenticated`, `csrf_missing`, `invalid_credentials`, `already_setup`, `track_not_found`, `album_not_found`, `artist_not_found`, `invalid_sort`, `invalid_filter`, `invalid_query`, `range_not_satisfiable`, `scan_already_running`, `rate_limited`, `internal_error`.

## Acceptation

- Conformité verte sur `server-effect`, seul backend maintenu ([ADR-0025](../../adr/0025-cloture-arene-backend-effect.md)), sur la matrice S1.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm fmt --check` verts.
- Démonstration manuelle : setup, scan de 12 fixtures, recherche accentuée, stream avec seek dans VLC ou le navigateur, téléchargement, lecture sur téléphone via Tailscale.
- Rapport `docs/spec/arena.md` : mesures S1 relevées avant la clôture de l'arène.
