# sonar

Application musicale self-hosted : serveur chez soi, clients connectés, bibliothèque possédée et acquisition à la demande. Le différenciateur est le **moteur de tags et de playlists**, pas la plomberie audio.

Le contrat HTTP gelé vit dans [docs/spec/contract/openapi.yaml](docs/spec/contract/openapi.yaml) ; les décisions dans [docs/spec/00-decisions.md](docs/spec/00-decisions.md). Le juge de l'arène (backend Effect vs fork Navidrome) est la suite de conformité.

## Développement

Prérequis : Node ≥ 24, pnpm 12, ffmpeg/ffprobe.

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm test && pnpm fmt:check
pnpm check:contract
pnpm --filter @sonar/server-effect db:migrate
pnpm --filter @sonar/server-effect server   # http://127.0.0.1:8080
```

Première utilisation : `GET /auth/status` renvoie `setupRequired: true`, puis `POST /auth/setup` crée l'owner. Le scan se déclenche par `POST /library/scan?wait=true` (session + `X-Sonar-CSRF`).

## Docker / OrbStack

```bash
cp .env.example .env        # change SONAR_SECRET
mkdir -p data/inbox data/library data/cache
docker compose up -d --build
curl -s http://127.0.0.1:8080/health
```

Le port est publié sur `127.0.0.1` : l'accès distant passe par Tailscale (`tailscale serve`), jamais par une IP publique.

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

## Arborescence

```
apps/server-effect/   backend A (Effect, SQLite, ffmpeg)
apps/web/             client TanStack Start + Solid (S2)
packages/contract/    schéma SQL canonique
packages/conformance/ juge de l'arène
docs/                 décisions, domaine, ADR, glossaire, tickets
```
