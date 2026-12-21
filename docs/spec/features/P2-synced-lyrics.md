# Spec — P2 : Paroles synchronisées dans un panneau latéral (S10-003)

Statut : livré par [S10-003](../../tickets/S10-003-synced-lyrics.md).

## Objectif

Afficher les paroles synchronisées (ou brutes) de la piste en cours dans un panneau latéral ouvrable depuis la barre de lecture, en privilégiant les fichiers `.lrc` locaux puis la source externe documentée **LRCLIB**.

## Source externe documentée

- **LRCLIB** (<https://lrclib.net/docs>) : service public gratuit sans clé d'API (`GET https://lrclib.net/api/get?track_name=&artist_name=&album_name=&duration=`).
- Désactivable par configuration (`SONAR_LYRICS_OFFLINE=1`).
- En cas d'échec réseau ou de délai dépassé (4 s), le serveur répond `200` avec `source: "none"` sans bloquer la lecture.

## Règles métier

- **Priorité** : fichier `.lrc` local compagnon (même chemin que le fichier audio géré ou source, extension `.lrc`) avant toute requête LRCLIB.
- **Format LRC** : horodatages `[mm:ss.xx]` ou `[mm:ss.xxx]` (y compris horodatages multiples par ligne), triés par `timeMs` croissant ; balises de métadonnées (`[ar:...]`, `[ti:...]`, etc.) ignorées.
- **Contrat HTTP** : `GET /api/v1/tracks/{trackId}/lyrics` (session requise) renvoie `TrackLyrics` (`trackId`, `source: "local" | "lrclib" | "none"`, `synced`, `lines`, `plain`, `attribution`).
- **Panneau latéral** : ouvrable/fermable depuis la barre de lecture (mutuellement exclusif avec les panneaux file et raccourcis, fermable par `Échap`). La ligne correspondant à `player.position()` est mise en évidence (`aria-current="true"`). Cliquer une ligne synchronisée déplace la lecture à cet instant (`seekTo`). La source (`attribution`) est affichée en pied de panneau.

## Hors périmètre

- Édition ou écriture de fichiers `.lrc` depuis l'interface.
- Recherche manuelle de paroles alternatives.

## Erreurs attendues

- `401` sans session.
- `404` si `trackId` est inconnu.
- LRCLIB indisponible ou sans résultat : `200` avec `source: "none"`, `lines: []`, `plain: null`.
