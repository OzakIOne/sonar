# Plugin yt-dlp

Télécharge l'audio que [yt-dlp](https://github.com/yt-dlp/yt-dlp) sait extraire directement dans l'inbox de sonar, avec les tags écrits dans le fichier : le scan suivant les range dans la bibliothèque comme n'importe quel import.

L'adaptateur est un module TypeScript mince. Tout le travail yt-dlp vit dans un paquet Python piloté par [uv](https://docs.astral.sh/uv/) : `uv.lock` fixe yt-dlp, uv installe son propre interpréteur et l'environnement sous `SONAR_DATA_DIR`, et le dépôt ne demande aucune installation Python globale.

## Prérequis

- `uv` sur le `PATH`, ou `SONAR_YTDLP_UV` pointant vers le binaire.
- `ffmpeg`, pour l'extraction audio, les métadonnées et la pochette. sonar l'exige déjà pour la transcodification.
- Réseau vers PyPI au premier lancement, puis vers les sites à télécharger.

## Première exécution

```bash
curl -X POST http://127.0.0.1:8080/api/v1/plugins/yt-dlp/actions/doctor \
  -H 'Content-Type: application/json' -b cookie.txt -H 'x-csrf-token: …' \
  -d '{}'
```

L'action construit l'environnement Python au premier appel et répond `{ python, ytDlp, ffmpegPath, ready, uv, venvDir, pythonDir, inboxDir }`. `ready: false` signifie que `ffmpeg` manque ; le téléchargement échouera au post-traitement.

## Actions

| Action | Entrée | Réponse |
| --- | --- | --- |
| `doctor` | aucune | versions, chemins et `ready` |
| `info` | `{ url, playlist? }` | `{ item }` : métadonnées normalisées, sans téléchargement |
| `search` | `{ query, limit? }` | `{ query, items }`, plafond 50, défaut 10 |
| `download` | `{ url, audioFormat?, playlist?, embedMetadata?, embedThumbnail? }` | `{ jobId }`, le téléchargement continue en tâche de fond |
| `jobs` | aucune | `{ jobs, running }` |
| `cancel` | `{ jobId }` | `{ cancelled }` |
| `config` | aucune, ou `{ patch }` | `{ config, defaults }` |

Les actions passent par `POST /api/v1/plugins/yt-dlp/actions/{action}` avec une session de propriétaire et un jeton CSRF. Un champ absent retombe sur la configuration persistée.

## Où arrivent les fichiers

`SONAR_INBOX_DIR` (défaut `$SONAR_DATA_DIR/inbox`). yt-dlp écrit `<titre> [<id>].<ext>` ; `embedMetadata` écrit titre, artiste (repli sur l'uploadeur) et album (repli sur le titre de playlist), `embedThumbnail` ajoute la pochette convertie en JPEG. Le fichier n'apparaît dans l'inbox qu'une fois complet, donc un scan concurrent ne peut pas ingérer un fichier partiel.

Le plugin ne déclenche pas le scan : l'import se fait au prochain `POST /api/v1/library/scan`, manuel ou planifié.

`audioFormat` vaut `best` par défaut et conserve le codec source, ce qui évite une ré-encodage. Les valeurs `flac`, `m4a`, `mp3`, `opus`, `ogg` et `wav` forcent une conversion.

`playlist` est faux par défaut : une URL de playlist ne télécharge que la vidéo pointée.

## Tâches de fond

`download` rend la main tout de suite : un processus `uv run` détaché exécute `python -m sonar_ytdlp download <jobDir>` et écrit son avancement sur disque.

```
$SONAR_DATA_DIR/plugins/yt-dlp/jobs/<jobId>/
  request.json    entrée validée et inbox cible
  job.json        pid, démarrage, annulation
  progress.json   dernier événement yt-dlp (octets, vitesse, ETA)
  result.json     succès avec l'item et ses fichiers, ou échec avec code et message
  log.txt         sorties du processus
```

`jobs` recoupe ces fichiers avec le pid : résultat présent → `done` ou `failed`, pid vivant → `running`, pid mort sans résultat → `failed`, annulation demandée et pid mort → `cancelled`. Une tâche dont le pid vit encore mais qui n'a rien écrit depuis 30 minutes est déclarée `failed` : yt-dlp écrit son avancement toutes les demi-secondes, donc un silence de 30 minutes signale un processus bloqué.

`concurrency` (défaut 1) borne les téléchargements simultanés ; au-delà, `download` répond `busy` au lieu d'empiler un travail. `cancel` envoie `SIGTERM` au processus ; les fichiers `.part` restants ne sont jamais ingérés et peuvent être supprimés à la main.

## Configuration

Persistée dans `$SONAR_DATA_DIR/plugins/yt-dlp/state.json` par le storage du plugin.

| Clé | Défaut | Effet |
| --- | --- | --- |
| `audioFormat` | `best` | codec de sortie |
| `playlist` | `false` | télécharger la playlist entière |
| `embedMetadata` | `true` | écrire les tags |
| `embedThumbnail` | `true` | écrire la pochette |
| `concurrency` | `1` | téléchargements simultanés, de 1 à 8 |
| `cookieFile` | `null` | fichier de cookies Netscape pour les vidéos privées |
| `proxy` | `null` | proxy passé à yt-dlp |
| `retries` | `3` | tentatives réseau, de 0 à 10 |

```json
{ "patch": { "audioFormat": "opus", "concurrency": 2 } }
```

## Le côté Python

```
python/
  pyproject.toml   dépendance yt-dlp, groupe dev pytest
  uv.lock          versions figées, généré par `uv lock`
  src/sonar_ytdlp/ cli, options yt-dlp, normalisation, tâche de téléchargement
  tests/           pytest sur les options, la normalisation et le protocole
```

```bash
cd plugins/yt-dlp/python
uv run pytest          # tests
uv lock                # après une modification de pyproject.toml
uv run python -m sonar_ytdlp doctor
```

Protocole : `python -m sonar_ytdlp <commande>` lit une requête JSON sur stdin et écrit des événements JSON sur stdout, le dernier portant `{"event":"result"}` ou `{"event":"error","code","message"}`. `download` est la seule commande qui prend un répertoire en argument et écrit ses fichiers sur disque.

uv reçoit trois variables d'environnement pour rester dans le volume de données : `UV_PROJECT_ENVIRONMENT` (`plugins/yt-dlp/venv`), `UV_CACHE_DIR` (`plugins/yt-dlp/uv-cache`) et `UV_PYTHON_INSTALL_DIR` (`plugins/yt-dlp/python`).

Le processus enfant ne reçoit qu'un environnement minimal : `PATH`, `HOME`, `LANG`, les variables TLS et les proxies. Aucun secret du serveur (`SONAR_SECRET`, tokens) ne lui est transmis.

## Erreurs

| Code | Sens |
| --- | --- |
| `uv_missing` | `uv` introuvable ; installer uv ou définir `SONAR_YTDLP_UV` |
| `timeout` | la commande n'a pas répondu dans le délai de l'action |
| `python_failed` | l'environnement Python ou yt-dlp a échoué ; `log.txt` et stderr portent la cause |
| `invalid_input` | entrée refusée par le schéma ou par yt-dlp |
| `busy` | `concurrency` téléchargements déjà en cours |
| `not_found` | `jobId` inconnu |
| `download_failed` | yt-dlp a échoué (URL, réseau, site non supporté) |

## Docker

L'image serveur installe `uv` ; sans lui, `doctor` répond `uv_missing` et aucun téléchargement ne démarre. Les fichiers `python/` sont montés en lecture seule depuis le dépôt, et l'environnement Python vit dans le volume `/data`.
