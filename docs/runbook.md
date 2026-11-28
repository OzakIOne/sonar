# Runbook d'exploitation

## Topologie

- Un serveur sonar (Mac/OrbStack aujourd'hui, NixOS plus tard), un volume `/data`.
- Accès distant via **Tailscale** uniquement : `tailscale serve https / http://127.0.0.1:8080`. Aucune IP publique, aucune redirection de port.
- Clients : navigateur, PWA installée, scripts locaux.

## Variables

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `SONAR_SECRET` | clé des sessions, du CSRF et du chiffrement des tokens | **à définir** |
| `SONAR_DB_PATH` | base SQLite | `./data/sonar.db` |
| `SONAR_INBOX_DIR` / `SONAR_LIBRARY_DIR` | import / arbre géré (même volume) | `./data/inbox`, `./data/library` |
| `SONAR_CACHE_DIR` | transcodes, pochettes, cache éphémère | `./data/cache` |
| `SONAR_TRANSCODE_CACHE_BYTES` | plafond du cache de transcode | 2 GiB |
| `SONAR_ACQUISITION_MANIFEST` | manifeste du provider local | vide |
| `SONAR_YTMUSIC_IMPORT_PATH` | export JSON par défaut | vide |
| `SONAR_SCROBBLE_OFFLINE` | coupe la livraison réseau (tests) | `0` |
| `SONAR_LOG_FORMAT` | logs Effect `pretty` ou `json` | `pretty` |
| `SONAR_OTLP_ENDPOINT` | export OTLP HTTP (traces, métriques, logs) ; vide = désactivé | vide |
| `LASTFM_API_KEY` / `LASTFM_SHARED_SECRET` | scrobble Last.fm | vide |

Les secrets vivent dans le Secret Catalog (Bitwarden) : `secret get LASTFM_API_KEY`, jamais dans un fichier du repo.

## Démarrage et vérification

```bash
docker compose up -d --build
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/version
```

`/health` répond 503 si la base ou ffmpeg est indisponible. Premier démarrage : `GET /auth/status` → `setupRequired`, puis `POST /auth/setup`.

Trois conteneurs : `server`, `web`, `caddy`. Caddy sert le client et proxifie `/api`, `/health`, `/version`, `/openapi.json` et `/download` vers le serveur — une seule origine, donc cookies de session valides.

Le serveur marque au démarrage tout job `queued`/`running` comme `failed` code `interrupted` : un scan interrompu ne bloque plus la file.

## Sauvegarde

```bash
pnpm --filter @sonar/server-effect db:backup
# → data/backups/sonar-<horodatage>.db, vérifié par PRAGMA integrity_check
```

- À planifier quotidiennement (cron ou timer systemd) ; le backup utilise `VACUUM INTO`, donc cohérent serveur allumé.
- Conserver 14 jours, copier hors machine (Tailscale, restic, rsync).
- Refuse d'écraser une sauvegarde existante : le nom horodaté est volontaire.

## Restauration (drill trimestriel)

```bash
docker compose down
cp data/backups/sonar-<horodatage>.db data/sonar.db
rm -f data/sonar.db-wal data/sonar.db-shm
docker compose up -d
curl -fsS http://127.0.0.1:8080/health
curl -fsS http://127.0.0.1:8080/api/v1/library/stats   # après login
```

Le drill doit être fait sur une copie du volume avant de toucher la production.

## Mise à jour

```bash
git pull
docker compose build
docker compose up -d
```

Les migrations tournent au démarrage. Un changement de schéma pré-release peut exiger une base neuve : vérifier `schema_migrations` avant de promettre une mise à jour sans reprise de données.

## Export portable

```bash
pnpm --filter @sonar/server-effect db:export
```

Format : [docs/spec/export.md](spec/export.md). À faire avant toute opération risquée (migration, changement de machine).

## Pannes connues

| Symptôme | Diagnostic | Action |
| --- | --- | --- |
| `/health` 503, `ffmpeg: missing` | ffmpeg absent de l'image | reconstruire l'image, vérifier `ffmpeg -version` |
| Scan bloqué `running` | process tué en plein scan | redémarrer : le job passe `failed/interrupted`, relancer le scan |
| Stream 404 sur une piste existante | fichier déplacé hors de l'arbre | relancer un scan ; la piste passe `missing` |
| Transcodes qui remplissent le disque | plafond trop haut | baisser `SONAR_TRANSCODE_CACHE_BYTES`, purger `data/cache` |
| Scrobbles `pending` qui ne partent pas | token/clés absents ou hors-ligne | vérifier `GET /settings/scrobbling`, relancer après configuration |
