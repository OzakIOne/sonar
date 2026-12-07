# sonar

Application musicale self-hosted : serveur chez soi, clients connectés, bibliothèque possédée et acquisition à la demande. Le différenciateur est le **moteur de tags et de playlists**, pas la plomberie audio.

Le contrat HTTP gelé vit dans [docs/spec/contract/openapi.yaml](docs/spec/contract/openapi.yaml) ; les décisions dans [docs/spec/00-decisions.md](docs/spec/00-decisions.md). Le backend unique est `apps/server-effect` ([ADR-0025](docs/adr/0025-cloture-arene-backend-effect.md)), vérifié par la suite de conformité (`pnpm conformance`).

![Bibliothèque](docs/screens/library.png)

## Développement

Prérequis : Node ≥ 24, pnpm 12, ffmpeg/ffprobe.

```bash
pnpm install
pnpm check                     # quatre couches de lint, typecheck, tests, fmt, contrat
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

Le client S2 inclut l'accueil, la bibliothèque, les albums, les artistes, les tags, les playlists, la console DSL, la file, le hors-ligne et la découverte. Voir [les tickets du client](docs/tickets/S2.md) et la [description du produit](docs/product.md).

## Tests de bout en bout

```bash
pnpm exec playwright install chromium   # une fois
pnpm e2e
pnpm e2e:pwa
```

La suite E2E utilise une base temporaire et un scan réel. Elle vérifie les parcours web, dont la lecture et l'accessibilité sur ordinateur et mobile. La suite PWA utilise le build de production et vérifie aussi la lecture audio après un téléchargement, une coupure réseau et un rechargement. Voir les [commandes et résultats](docs/verification.md).

## Plugins

Des modules TypeScript locaux ajoutent des actions HTTP et des hooks au serveur, et peuvent avoir une page dédiée dans le client.

```bash
SONAR_PLUGINS_DIR=./plugins pnpm --filter @sonar/server-effect server
```

Guide complet : [docs/plugins.md](docs/plugins.md). Exemples fournis : [plugins/listening-stats](plugins/listening-stats/plugin.json), [plugins/midnight-synth](plugins/midnight-synth/plugin.json) et [plugins/streamrip](plugins/streamrip/plugin.json), le téléchargeur Qobuz, Tidal, Deezer et SoundCloud.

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
curl -fsS -H 'Accept: text/html' -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/login
```

Trois services : `server` (API Effect), `web` (client Effect UI statique) et `caddy` (passerelle). Caddy sert le client et l'API sur la même origine pour les cookies de session. Seul Caddy publie un port sur `127.0.0.1`. Pour l'accès distant, utilisez Tailscale (`tailscale serve`).

Image vérifiée le 2026-11-27 : build Docker OK, conteneur `/health` 200, `POST /auth/setup` 201, migrations au démarrage.

Un seul volume `/data` : inbox, bibliothèque et base doivent être sur le même système de fichiers pour que l'import par **hardlink** ne duplique rien.

## Sauvegarde et restauration

Suivez le [runbook de sauvegarde et de restauration](docs/runbook.md#sauvegarde). Indiquez le chemin absolu de la base réellement montée. Le CLI crée une sauvegarde cohérente même quand le serveur tourne et refuse d'écraser une sauvegarde existante. Testez la restauration sur une copie avant une mise à jour qui change le schéma.

## Conformité

Lancez la suite contre une [instance de test isolée](docs/verification.md#conformance-juge-du-contrat), jamais contre l'instance déployée. Le [guide de conformité](packages/conformance/README.md) décrit les contrôles.

Exploitation (Tailscale, sauvegardes, restauration, pannes) : [docs/runbook.md](docs/runbook.md).

Description fonctionnelle détaillée et captures : [docs/product.md](docs/product.md).
Commandes et résultats de vérification : [docs/verification.md](docs/verification.md).
Passation et décisions en attente : [docs/handoff.md](docs/handoff.md).

## État des vérifications

Voir le [relevé de vérification](docs/verification.md) pour les résultats locaux et les limites de couverture. Les [runs GitHub Actions](https://github.com/OzakIOne/sonar/actions/workflows/ci.yml) indiquent l'état de `main`.

## Limites assumées

- Providers distants (Qobuz, Deezer, YouTube) : interface prête, implémentations **non branchées** faute de credentials, qui répondent `503 provider_unavailable`. La file d'acquisition ne branche que `local` (manifeste de développement) et `lidarr` quand il est configuré.
- Import YouTube Music : format JSON documenté uniquement ; l'API `ytmusicapi` n'est pas branchée, les envois `headers` répondent `422 import_requires_export`.
- Pas d'importeur inverse pour l'export JSON (sortie seulement).
- Pas de gapless, pas de mode clair, pas de CarPlay natif ; ces choix sont des ADR, pas des oublis.
- Le fork Navidrome en Go est abandonné et supprimé ([ADR-0025](docs/adr/0025-cloture-arene-backend-effect.md)) : `apps/server-effect` est l'unique backend, et la conformité le vérifie.

## Arborescence

```
apps/server-effect/   backend unique (Effect, SQLite, ffmpeg)
apps/web/             client Effect UI + Vite, service worker au build
apps/mcp/             serveur MCP pour clients LLM
packages/api-client/  client typé du contrat OpenAPI
packages/contract/    schémas du domaine (db, plugin)
packages/conformance/ juge du contrat (55 contrôles HTTP)
packages/i18n/        clés de traduction partagées
plugins/              modules locaux (actions HTTP, hooks, pages)
scripts/              vérifications (contrat, tickets, anti-slop)
tools/                plugins Oxlint et règles ast-grep des quatre couches de lint
docs/                 décisions, domaine, ADR, glossaire, tickets
```
