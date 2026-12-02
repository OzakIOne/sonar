# Vérification — commandes et résultats observés

Vérifications locales sur macOS arm64, Node 24 et pnpm 12. Les résultats GitHub Actions sont séparés des résultats locaux.

## Contrôles locaux

```bash
pnpm check       # lint + typecheck + tests + fmt + contrat — tout doit passer
```

`pnpm check` lance le lint typé, le lint Effect, le typage des paquets, Vitest, le contrôle du format et la validation du contrat. Résultat du 2 décembre 2026 : 295 tests sur 295, zéro avertissement de lint et format conforme. Le contrôle OpenAPI signale deux avertissements existants sur les chemins des plugins.

## Conformance (juge du contrat)

```bash
pnpm conformance:fixtures
mkdir -p /tmp/sonar-conf/{inbox,library,cache}
cp -R packages/conformance/fixtures/library/. /tmp/sonar-conf/inbox/
SONAR_DATA_DIR=/tmp/sonar-conf SONAR_DB_PATH=/tmp/sonar-conf/sonar.db \
SONAR_INBOX_DIR=/tmp/sonar-conf/inbox \
SONAR_ACQUISITION_MANIFEST="$PWD/packages/conformance/fixtures/acquisition/manifest.json" \
SONAR_IMPORT_DIR="$PWD/packages/conformance/fixtures/import" \
SONAR_SCROBBLE_OFFLINE=1 \
SONAR_LIBRARY_DIR=/tmp/sonar-conf/library SONAR_CACHE_DIR=/tmp/sonar-conf/cache \
SONAR_PORT=8080 node apps/server-effect/src/main.ts

SONAR_BASE_URL=http://127.0.0.1:8080 pnpm conformance
```

Résultat sur Effect : 33 contrôles sur 33, dont les favoris, le rejet de `special:downloaded` et l'égalité du contrat servi. Aucun résultat sur Go.

La suite couvre : contrat servi = contrat gelé, auth/CSRF, scan/stats, pagination, stream (Range, HEAD, 304, 416), transcode, pochettes, tags/alias/parents/précédence, DSL, playlists (manuel/auto/hybride, conflit, gel), acquisition (découverte locale, doublon, idempotence, cache), scrobble (seuil, réglages sans fuite, outbox), import YouTube Music, export JSON, jobs, logout.

## e2e (navigateur réel)

```bash
pnpm exec playwright install chromium   # une fois
pnpm e2e
```

Résultats Chromium du 2 décembre 2026 : 32 scénarios sur 32 avec `pnpm e2e`, dont le raccourci `g f` en cours de lecture et les favoris sur ordinateur et mobile.

`pnpm e2e:pwa` construit le client statique et le sert avec l'API sur la même origine. Les quatre scénarios passent : rechargement du client hors-ligne, lecture réelle d'une piste téléchargée, absence de repli réseau après éviction et verrouillage après déconnexion.

Captures : `/tmp/sonar-e2e-shots` (curatées dans `docs/screens/`).

## Docker

```bash
docker build -t sonar .
docker run -d --name sonar -p 127.0.0.1:8080:8080 -v "$PWD/data:/data" -e SONAR_SECRET=... sonar
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/openapi.json
```

Les deux images se construisent sous OrbStack. Le smoke test backend obtient `200` sur `/health`, `/version` et `/openapi.json`. Le smoke test web obtient `200` sur `/login` et `/sw.js`, et `404` sur un asset absent.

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

Le [run du 1er décembre 2026](https://github.com/OzakIOne/sonar/actions/runs/46729467173) a validé `check` et `conformance`. Deux scénarios E2E échouaient sur `g f` pendant la lecture. Le smoke test web Docker échouait avant que Caddy accepte les connexions. Les corrections ont été vérifiées en local, pas sur un nouveau run GitHub Actions.

## Ce qui n'est PAS couvert

- Providers Qobuz/Deezer/YouTube (interfaces seules, `503 provider_unavailable`).
- Import réseau YouTube Music (export JSON uniquement).
- La conformité du backend Go et le comportement de la PWA sur Safari iOS ne sont pas vérifiés par ces commandes.
- Last.fm réel (clés non disponibles dans la session) ; la livraison est couverte par un faux serveur HTTP.
