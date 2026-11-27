# Vérification — commandes et résultats observés

Dernière passe : 2026-11-27, macOS arm64, Node 24.11, pnpm 12.23, ffmpeg 8, Go 1.27 via Nix (pour l'arène B).

## Contrôles locaux

```bash
pnpm lint        # oxlint --type-check --type-aware — 0 warning
pnpm typecheck   # 6 paquets — OK
pnpm test        # 22 fichiers, 76 tests
pnpm fmt:check   # oxfmt — clean
pnpm check:contract  # Ruby — OK
```

## Conformance (juge du contrat)

```bash
pnpm conformance:fixtures
mkdir -p /tmp/sonar-conf/{inbox,library,cache}
cp -R packages/conformance/fixtures/library/. /tmp/sonar-conf/inbox/
SONAR_DATA_DIR=/tmp/sonar-conf SONAR_DB_PATH=/tmp/sonar-conf/sonar.db \
SONAR_INBOX_DIR=/tmp/sonar-conf/inbox \
SONAR_ACQUISITION_MANIFEST="$PWD/packages/conformance/fixtures/acquisition/manifest.json" \
SONAR_SCROBBLE_OFFLINE=1 \
SONAR_LIBRARY_DIR=/tmp/sonar-conf/library SONAR_CACHE_DIR=/tmp/sonar-conf/cache \
SONAR_PORT=8080 node apps/server-effect/src/main.ts

SONAR_BASE_URL=http://127.0.0.1:8080 pnpm conformance   # 27/27
```

Couvre : contrat servi = contrat gelé, auth/CSRF, scan/stats, pagination, stream (Range, HEAD, 304, 416), transcode, pochettes, tags/alias/parents/précédence, DSL, playlists (manuel/auto/hybride, conflit, gel), acquisition (découverte locale, doublon, idempotence, cache), scrobble (seuil, réglages sans fuite, outbox), import YouTube Music, export JSON, jobs, logout.

## e2e (navigateur réel)

```bash
pnpm exec playwright install chromium   # une fois
pnpm e2e
```

PWA (production) : `pnpm e2e:pwa` construit le client, démarre le serveur de production sur 3131, installe le service worker, coupe le réseau, recharge et vérifie que le shell s'affiche.

18 tests : login UI, bibliothèque 12 pistes, recherche, lecture vérifiée par `navigator.mediaSession.metadata`, album + tags (création et application réelles), playlists (règle dans l'inspecteur, aperçu, pin), hors-ligne (téléchargement + lecture réseau coupé), mobile 390 px, accessibilité axe WCAG A/AA sur 11 pages desktop + 2 pages mobiles.

Captures : `/tmp/sonar-e2e-shots` (curatées dans `docs/screens/`).

## Docker

```bash
docker build -t sonar .
docker run -d --name sonar -p 127.0.0.1:8080:8080 -v "$PWD/data:/data" -e SONAR_SECRET=... sonar
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/openapi.json
```

Observé : build OK, `/health` 200, `/openapi.json` 200, `POST /auth/setup` 201.

### Pile complète (serveur + client + reverse proxy)

```bash
docker compose up -d --build
curl -s http://127.0.0.1:8080/health          # 200
curl -s -o /dev/null -w "%{http_code}\n" \
  http://127.0.0.1:8080/login                 # 200 (client)
curl -s http://127.0.0.1:8080/openapi.json    # contrat
```

Observé sur la pile réelle : `health` 200, `login` 200 (rendu client), `openapi.json` 200, `POST /auth/setup` 201, `GET /auth/me` 200, scan 200, `GET /library/export` 200 — tout passe par Caddy, **une seule origine**, donc les cookies de session fonctionnent.

## CI

Workflow `.github/workflows/ci.yml` : `check`, `conformance`, `e2e`, `docker`. Dernier run sur `main` : **4/4 success** (~1 min 20 s). Repo public pour éviter le blocage billing GitHub Actions.

## Ce qui n'est PAS couvert

- Démarrage hors-ligne complet (service worker précaché généré et servi, non testé par un e2e).
- Providers Qobuz/Deezer/YouTube (interfaces seules, `503 provider_unavailable`).
- Import réseau YouTube Music (export JSON uniquement).
- Arena backend B : build et démarrage vérifiés, timebox non lancé, conformité non tentée.
- Last.fm réel (clés non disponibles dans la session) ; la livraison est couverte par un faux serveur HTTP.
