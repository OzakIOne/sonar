# Plugin yt-dlp

Télécharge l'audio ou le clip vidéo que [yt-dlp](https://github.com/yt-dlp/yt-dlp) sait extraire directement dans l'inbox de sonar, avec les tags écrits dans le fichier : le scan suivant range l'audio dans la bibliothèque et les clips vidéo dans la page « Clips ».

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
| `download` | `{ url, mediaMode?, audioFormat?, videoFormat?, playlist?, embedMetadata?, embedThumbnail? }` | `{ jobId }`, le téléchargement continue en tâche de fond |
| `jobs` | aucune | `{ jobs, running }` |
| `cancel` | `{ jobId }` | `{ cancelled }` |
| `clear` | aucune | `{ cleared }`, supprime les tâches terminées, en échec ou annulées |
| `config` | aucune, ou `{ patch }` | `{ config, defaults }` sans modification, `{ config }` après un patch |

Les actions passent par `POST /api/v1/plugins/yt-dlp/actions/{action}` avec une session de propriétaire et un jeton CSRF. Un champ absent retombe sur la configuration persistée.

## Interface web

`/plugins/yt-dlp`, réservé au propriétaire, remplace le formulaire JSON par un panneau dédié au-dessus du lanceur d'actions brut :

- **Télécharger audio ou clip** : contenu (`Audio`, `Clip vidéo`, `Audio + clip`), URL, format audio (`best`, `flac`, `m4a`, `mp3`, `opus`, `ogg`, `wav`), format vidéo (`mp4`, `webm`, `mkv`), pochette, métadonnées et playlist entière ;
- **Réglages par défaut** : les dix clés de configuration ci-dessous, enregistrées par `config` ; les champs proxy et cookies vides sont effacés, et le formulaire de téléchargement reprend les valeurs enregistrées ;
- **Téléchargements** : état, avancement en pourcentage (ou message ou fichier en cours), blocage, fichiers et erreur ; rafraîchissement automatique toutes les deux secondes tant qu'une tâche tourne, annulation par `cancel` ;
- **Diagnostic** : bouton `doctor` et affichage de `python`, `yt-dlp`, `ffmpeg` et `ready`.

Les actions `info` et `search` restent disponibles dans le panneau « Lancer une action » avec leur entrée JSON.

## Où arrivent les fichiers

L'inbox effective du serveur, transmise par `context.inboxDir` : `SONAR_INBOX_DIR` si elle est définie, sinon le chemin choisi dans **Réglages → Bibliothèque**, sinon `./data/inbox`. yt-dlp écrit `<titre> [<id>].<ext>` ; `embedMetadata` écrit titre, artiste (repli sur l'uploadeur) et album (repli sur le titre de playlist), `embedThumbnail` ajoute la pochette convertie en JPEG.

yt-dlp télécharge et post-traite dans `<jobDir>/staging`, puis déplace le fichier fini dans l'inbox : un scan concurrent ne voit jamais un téléchargement en cours. Le dossier de staging est supprimé à la fin de la tâche.

Une fois la tâche terminée avec succès, le plugin appelle `requestLibraryScan()` : le serveur lance un scan incrémental de l'inbox, sans `POST /api/v1/library/scan` manuel. Le suivi de la tâche vit dans le processus serveur ; après un redémarrage pendant un téléchargement, l'import attend le prochain scan.

`audioFormat` vaut `best` par défaut et conserve le codec source, ce qui évite une ré-encodage. Les valeurs `flac`, `m4a`, `mp3`, `opus`, `ogg` et `wav` forcent une conversion. `ogg` demande à yt-dlp l'encodeur `vorbis`, seul nom que son post-traitement connaisse pour ce conteneur.

`playlist` est faux par défaut : une URL de playlist ne télécharge que la vidéo pointée. Une playlist demandée continue après une entrée indisponible (`ignoreerrors: only_download`) et son résultat liste les fichiers réellement écrits, de sorte qu'une piste bloquée ne fait pas perdre les autres.

Les connexions sont bornées par `socket_timeout` (60 s) et `retries` : un pair muet fait échouer la tâche au lieu de la laisser pendre.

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

`jobs` recoupe ces fichiers dans cet ordre : `result.json` présent → `done` ou `failed`, annulation demandée → `cancelled`, pid vivant → `running`, pid mort sans résultat → `failed`. Une tâche vivante mais silencieuse depuis 30 minutes reste `running` avec `stalled: true` : elle ne compte plus dans `concurrency`, sinon un pair bloqué interdirait tout nouveau téléchargement, mais elle n'est pas déclarée morte pour autant. Les tâches terminées sont supprimées après 14 jours, et `jobs` rend les 50 plus récentes.

`concurrency` (défaut 1) borne les téléchargements simultanés ; au-delà, `download` répond `busy` au lieu d'empiler un travail. `cancel` envoie `SIGTERM` au groupe de processus, puis `SIGKILL` après une seconde. Il refuse avec `{ cancelled: false }` quand un résultat existe déjà, quand le pid ne répond plus, ou quand le worker est resté silencieux plus de 30 minutes : dans ces deux derniers cas le pid peut appartenir à un autre processus, et le signaler tuerait un innocent. Le dossier de staging d'une tâche annulée est supprimé.

## Configuration

Persistée par le storage du plugin dans le dossier de données du serveur : `$SONAR_DATA_DIR/plugins/yt-dlp/state.json`, soit `./data/plugins/yt-dlp/state.json` par défaut.

| Clé | Défaut | Effet |
| --- | --- | --- |
| `mediaMode` | `audio` | `audio`, `video` (clip seul) ou `both` (audio + clip) |
| `audioFormat` | `best` | codec de sortie audio |
| `videoFormat` | `mp4` | conteneur vidéo (`mp4`, `webm`, `mkv`) |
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

Une action qui refuse répond `{ "error": "…", "code": "…" }` : le message est lisible, le code est stable.

| Code | Sens |
| --- | --- |
| `uv_missing` | `uv` introuvable ; installer uv ou définir `SONAR_YTDLP_UV` |
| `timeout` | la commande n'a pas répondu dans le délai de l'action |
| `python_failed` | l'environnement Python ou yt-dlp a échoué ; `log.txt` et stderr portent la cause |
| `invalid_input` | entrée refusée par le schéma ou par yt-dlp |
| `busy` | `concurrency` téléchargements déjà en cours |
| `not_found` | `jobId` inconnu |
| `download_failed` | yt-dlp a échoué (URL, réseau, site non supporté) |
| `spawn_failed` | le processus de téléchargement n'a pas démarré ; vérifier `SONAR_YTDLP_UV` et le dossier des tâches |
| `protocol` | le worker a répondu une forme que les schémas ne connaissent pas |
| `action_failed` | échec inattendu sans code propre (lecture de la configuration, système de fichiers) |

## Docker

L'image serveur installe `uv` ; sans lui, `doctor` répond `uv_missing` et aucun téléchargement ne démarre. `compose.yaml` monte `./plugins` en lecture seule : le code Python est lu depuis le dépôt, et l'environnement Python, l'interpréteur, les tâches et le cache uv vivent dans le volume `/data`.
