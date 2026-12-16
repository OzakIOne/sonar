# Ticket S20-001 — Brancher yt-dlp comme plugin

Statut : fait. Vérifié par la commande ci-dessous plus un téléchargement réel dans une inbox temporaire (voir « Preuve »).

## Objectif

Pouvoir télécharger l'audio d'une URL gérée par [yt-dlp](https://github.com/yt-dlp/yt-dlp) dans l'inbox de sonar, avec des tags exploitables par le scan, sans toucher au serveur ni au contrat. Le plugin vit dans `plugins/yt-dlp/` et se sert de la surface plugins existante.

## Contexte

- yt-dlp est un projet Python : le réécrire en TypeScript comme streamrip contredirait la raison d'être de l'outil, qui suit les sites en continu.
- Un `pip install --user` ou un binaire système rend le plugin non reproductible et dépend de la machine.
- Le host de plugins exécute les actions en série et dans la requête HTTP : un téléchargement de plusieurs minutes ne peut pas y tenir.

## Décision

- Adaptateur TypeScript : schémas d'entrée, configuration persistée, cycle de vie des tâches, appels `uv`.
- Paquet Python `sonar_ytdlp` avec `pyproject.toml` et `uv.lock` : uv installe son interpréteur et l'environnement dans `$SONAR_DATA_DIR/plugins/yt-dlp/`, hors du dépôt.
- Protocole JSON sur stdin et stdout pour `info`, `search` et `doctor` ; pour `download`, un répertoire de tâche et des fichiers sur disque, afin qu'un redémarrage du serveur ne perde rien.
- Les fichiers arrivent dans `SONAR_INBOX_DIR`, balisés par yt-dlp : le scan existant les ingère.

## Critères d'acceptation

1. `doctor` construit l'environnement au premier appel et rapporte les versions de Python, de yt-dlp et de `ffmpeg`.
2. `search` et `info` répondent des métadonnées normalisées sans télécharger.
3. `download` rend un `jobId` immédiatement ; `jobs` suit l'avancement puis le résultat ; `cancel` arrête une tâche.
4. Un fichier téléchargé apparaît complet dans l'inbox, avec titre, artiste, album et pochette.
5. Au-delà de `concurrency`, `download` répond `busy` sans rien mettre en file.
6. Une tâche sans processus vivant ni résultat est rapportée `failed`, jamais `running`.
7. `uv` absent produit `uv_missing` avec un message actionnable.
8. Aucun changement de `packages/contract`, de l'OpenAPI ou du schéma SQL.

## Précisions de mise en œuvre

- La détection d'état recoupe `result.json` et le pid ; le silence de 30 minutes sert de garde-fou contre un pid réutilisé par un autre processus.
- uv reçoit `UV_PROJECT_ENVIRONMENT`, `UV_CACHE_DIR` et `UV_PYTHON_INSTALL_DIR` sous `SONAR_DATA_DIR`, sinon il écrirait dans le dossier du plugin, monté en lecture seule dans l'image.
- La dépendance est `yt-dlp[default]` : sans les extras, l'écriture des métadonnées et de la pochette échoue faute de `mutagen`, ce que le premier test réel a montré.
- L'audio par défaut est `best`, donc sans ré-encodage ; les autres codecs passent par `FFmpegExtractAudio`, et `ogg` y est demandé sous le nom `vorbis`, seul nom que le post-traitement de yt-dlp connaisse pour ce conteneur.
- Le téléchargement et le post-traitement se font dans `<jobDir>/staging`, déplacés dans l'inbox par yt-dlp à la fin : un scan concurrent ne voit qu'un fichier fini.
- Une playlist demandée continue après une entrée indisponible ; son résultat liste les fichiers réellement écrits.

## Commande de vérification

```bash
cd plugins/yt-dlp/python && uv run pytest && cd ../../.. \
  && pnpm exec vitest run plugins/yt-dlp apps/server-effect/src/plugins/yt-dlp-plugin.test.ts \
  && pnpm check
```

## Preuve

Depuis un répertoire de travail vide, sans aucune variable `SONAR_*`, un `download` réel sur une URL YouTube déclenché par l'action du plugin a produit `./data/inbox/<titre> [<id>].opus` avec titre et artiste écrits, `jobs` a rapporté `done` avec ce fichier, le dossier `staging` de la tâche a disparu et `data/plugins/yt-dlp/` a porté l'environnement uv et les tâches. `doctor` a répondu `ready: true` avec `inboxDir` à `./data/inbox`, la valeur que `server-config.ts` donne aussi. Le premier essai, mesuré avec `SONAR_INBOX_DIR` et `SONAR_DATA_DIR`, ne prouvait rien de tel : le plugin retombait sur `~/.local/share/sonar` alors que le serveur lit `./data`.

Suites au dernier passage : `uv run pytest` 31 tests, `vitest plugins/yt-dlp apps/server-effect/src/plugins/yt-dlp-plugin.test.ts` 35 tests, `pnpm check` vert sur ses six tâches.

## Hors périmètre

- Le remplacement du fournisseur d'acquisition ou de Lidarr.
- Le téléchargement d'une playlist par défaut, les DRM et les comptes payants au-delà d'un fichier de cookies.
- Le panneau dédié et ses options d'interface sont livrés par [S20-002](S20-002-plugin-yt-dlp-ui.md).
