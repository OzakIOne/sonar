# sonar

Application musicale self-hosted : serveur chez soi, clients connectés, bibliothèque possédée et acquisition à la demande. Le différenciateur est le **moteur de tags et de playlists**, pas la plomberie audio.

Le contrat HTTP gelé vit dans [docs/spec/contract/openapi.yaml](docs/spec/contract/openapi.yaml) ; les décisions dans [docs/spec/00-decisions.md](docs/spec/00-decisions.md). Le juge de l'arène (backend Effect vs fork Navidrome) est la suite de conformité.

![Bibliothèque](docs/screens/library.png)

## Développement

Prérequis : Node ≥ 24, pnpm 12, ffmpeg/ffprobe.

```bash
pnpm install
pnpm check
pnpm check:contract
pnpm --filter @sonar/server-effect db:migrate
pnpm --filter @sonar/server-effect server   # http://127.0.0.1:8080
```

Première utilisation : `GET /auth/status` renvoie `setupRequired: true`, puis `POST /auth/setup` crée l'owner. Le scan se déclenche par `POST /library/scan?wait=true` (session + `X-Sonar-CSRF`).

## Client web

```bash
pnpm --filter @sonar/server-effect server      # backend sur 127.0.0.1:8080
pnpm --filter @sonar/web dev                   # http://localhost:3000
```

Le client utilise Effect UI. En développement, Vite proxifie `/sonar-api` vers le backend. Pour changer le backend, renseigner `SONAR_DEV_BACKEND` ; le client garde `/sonar-api` par défaut.

En développement uniquement, Effect UI DevTools inspecte l'application : bouton dans le coin bas droit (timeline des messages, modèle, chaîne causale, time travel). Le serveur MCP qui l'accompagne écoute sur `http://127.0.0.1:4785/mcp` et démarre avec `pnpm --filter @sonar/web dev` ; `.mcp.json` le déclare pour les agents qui lisent ce fichier. Ses outils `list_sessions`, `list_instances`, `get_state`, `diff_state`, `find_instances`, `dispatch` et `wait` permettent de lire et piloter la page ouverte. Le port est fixé dans `apps/web/vite.config.ts` (`DevToolsVite.plugin({ port: 4785 })`).

Production : `pnpm --filter @sonar/web build` génère le client statique et son service worker dans `apps/web/.output/public`. Servir ce répertoire avec repli sur `index.html` pour les navigations ; Docker Compose configure Caddy pour servir le client et `/api` sur la **même origine** (cookies de session). Aucun CORS n'est ouvert.

Le shell S2 est fonctionnel (session, bibliothèque, albums, artistes, tags, playlists, console DSL, file, hors-ligne, découverte). Les écrans de la variante de layout restent à choisir : voir [docs/tickets/S2.md](docs/tickets/S2.md).

## Tests de bout en bout

```bash
pnpm exec playwright install chromium   # une fois
pnpm e2e
```

Playwright démarre le backend sur des fixtures neuves (base temporaire, scan réel) et le client, se connecte via l'UI, vérifie la lecture (MediaSession), l'album, les tags, les playlists, le hors-ligne, les onglets mobiles et l'accessibilité WCAG A/AA, puis écrit des captures dans `/tmp/sonar-e2e-shots`.

## Plugins

Des modules TypeScript locaux ajoutent des actions HTTP et des hooks au serveur, et peuvent avoir une page dédiée dans le client.

```bash
SONAR_PLUGINS_DIR=./plugins pnpm --filter @sonar/server-effect server
```

Guide complet : [docs/plugins.md](docs/plugins.md). Exemple : [plugins/listening-stats](plugins/listening-stats/plugin.json).

## Observabilité

Logs JSON ou pretty (`SONAR_LOG_FORMAT`), request-id propagé, métriques Effect, et export OTLP optionnel (`SONAR_OTLP_ENDPOINT`) : voir [docs/observability.md](docs/observability.md).

## MCP (LLM)

Le paquet `apps/mcp` expose sonar à un client MCP (Claude Desktop, DSH, etc.) : recherche, tags, playlists, DSL, acquisition explicite.

```bash
SONAR_URL=http://127.0.0.1:8080 SONAR_USERNAME=owner SONAR_PASSWORD='...' pnpm mcp
```

Détails, outils et configuration client : [apps/mcp/README.md](apps/mcp/README.md). Mode HTTP avec token : `pnpm mcp:http` (voir le README).

## Docker / OrbStack

```bash
cp .env.example .env        # SONAR_SECRET >= 32 caractères, obligatoire en production
mkdir -p data/inbox data/library data/cache
docker compose up -d --build
curl -s http://127.0.0.1:8080/health
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:8080/login
```

Trois services : `server` (API Effect), `web` (client TanStack Start), `caddy` (reverse proxy sur la **même origine**, indispensable pour les cookies de session). Seul Caddy publie un port, sur `127.0.0.1` : l'accès distant passe par Tailscale (`tailscale serve`), jamais par une IP publique.

Image vérifiée le 2026-11-27 : build Docker OK, conteneur `/health` 200, `POST /auth/setup` 201, migrations au démarrage.

Un seul volume `/data` : inbox, bibliothèque et base doivent être sur le même système de fichiers pour que l'import par **hardlink** ne duplique rien.

## Sauvegarde et restauration

```bash
pnpm --filter @sonar/server-effect db:backup
# → data/backups/sonar-<timestamp>.db, vérifié par PRAGMA integrity_check
```

Restauration (serveur arrêté) :

```bash
docker compose down
cp data/backups/sonar-<timestamp>.db data/sonar.db
rm -f data/sonar.db-wal data/sonar.db-shm
docker compose up -d
curl -s http://127.0.0.1:8080/health
```

La sauvegarde utilise `VACUUM INTO`, donc elle est cohérente même serveur allumé. Elle refuse d'écraser une sauvegarde existante.

## Conformité

```bash
pnpm conformance:fixtures
SONAR_INBOX_DIR="$PWD/packages/conformance/fixtures/library" \
SONAR_DB_PATH=/tmp/sonar-conformance/sonar.db \
SONAR_DATA_DIR=/tmp/sonar-conformance \
SONAR_LIBRARY_DIR=/tmp/sonar-conformance/library \
SONAR_CACHE_DIR=/tmp/sonar-conformance/cache \
pnpm --filter @sonar/server-effect server

SONAR_BASE_URL=http://127.0.0.1:8080 pnpm conformance
```

Détails : [packages/conformance/README.md](packages/conformance/README.md).

Exploitation (Tailscale, sauvegardes, restauration, pannes) : [docs/runbook.md](docs/runbook.md).

Description fonctionnelle détaillée et captures : [docs/product.md](docs/product.md).
Commandes et résultats de vérification : [docs/verification.md](docs/verification.md).
Passation et décisions en attente : [docs/handoff.md](docs/handoff.md).

## État vérifié (2026-11-27)

| Tranche | État | Preuve |
| --- | --- | --- |
| S1 socle | fait | scan 10k pistes en 8,5 s à froid, 0,51 s à chaud ; p95 API 15,8 ms ; premier octet 3,3 ms |
| S2 client | partiel : tout sauf le layout | 11 routes SSR en 200, build production, 90 tests |
| S3 tags/playlists | fait | conformance : alias, cycle, précédence, héritage, DSL, playlists hybrides, gel |
| S4 acquisition | local fait, providers réels bloqués | 29/29 conformance ; `503 provider_unavailable` sans credentials |
| S5 intégrations | fait sauf réseau | scrobble signé testé avec faux serveur, import JSON, export, runbook |
| Arène B | lancée le 2026-11-28 | fork `OzakIOne/navidrome`, branche `sonar-arena-b`, timebox 6 semaines |

Conformance : **30/30** sur base neuve. Checks : `pnpm lint` 0 warning, `pnpm typecheck` 7/7, `pnpm test` 28 fichiers / 90 tests, `pnpm fmt:check` clean.

> **CI et visibilité** : le dépôt est privé. GitHub Actions refuse de démarrer les jobs sur un repo privé tant que le billing du compte n'est pas réglé (« recent account payments have failed or your spending limit needs to be increased »). Les jobs ont tourné verts quand le repo était public ; en local, `pnpm check`, `pnpm e2e` et `pnpm e2e:pwa` restent la référence.

## Limites assumées

- Providers distants (Qobuz, Deezer, YouTube) : interface prête, implémentations **non branchées** faute de credentials. Le provider `local` sert de démonstration et de test.
- Import YouTube Music : format JSON documenté uniquement ; l'API `ytmusicapi` n'est pas branchée, les envois `headers` répondent `422 import_requires_export`.
- Pas d'importeur inverse pour l'export JSON (sortie seulement).
- Pas de gapless, pas de mode clair, pas de CarPlay natif ; ces choix sont des ADR, pas des oublis.
- CI écrite mais **jamais exécutée** : pas de remote GitHub.
- Arène backend B : buildée et mesurée en démarrage, timebox de six semaines non démarré.
- Écrans de la variante A/B/C : spec rédigée, layout non choisi, donc non codés.

## Arborescence

```
apps/server-effect/   backend A (Effect, SQLite, ffmpeg)
apps/web/             client TanStack Start + Solid (S2, shell fonctionnel)
packages/contract/    schéma SQL canonique
packages/conformance/ juge de l'arène
docs/                 décisions, domaine, ADR, glossaire, tickets
```
