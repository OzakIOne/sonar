# S20 — Plugin yt-dlp

Statut : livré par [S20-001](../../tickets/S20-001-plugin-yt-dlp.md) et [S20-002](../../tickets/S20-002-plugin-yt-dlp-ui.md).

Télécharger l'audio ou le clip vidéo d'une URL que [yt-dlp](https://github.com/yt-dlp/yt-dlp) sait extraire, sans quitter sonar, et les retrouver dans la bibliothèque (pistes audio et page « Clips ») au scan suivant. Le plugin vit hors du serveur, dans `plugins/yt-dlp/`, et n'ajoute aucune route au contrat : ses actions passent par la surface plugins déjà livrée.

## Parcours

- J'ouvre `/plugins/yt-dlp` : le panneau dédié expose les téléchargements, les réglages par défaut et le diagnostic sans écrire de JSON. Le lanceur d'actions brut reste disponible pour `info` et `search`.
- Je clique sur « Vérifier l'installation » (`doctor`). La première réponse peut prendre une minute (téléchargement de l'interpréteur et de yt-dlp) ; elle indique les versions de Python et de yt-dlp, le chemin de `ffmpeg` et `ready`.
- Je colle une URL et choisis le contenu (`audio`, `video` ou `both`), le format audio (`best`, `flac`, `m4a`, `mp3`, `opus`, `ogg` ou `wav`) et/ou le format vidéo (`mp4`, `webm` ou `mkv`), l'intégration de la pochette, l'écriture des métadonnées et le téléchargement de la playlist entière.
- `download` répond immédiatement avec un `jobId`. `jobs` montre l'avancement en octets et en vitesse, se rafraîchit toutes les deux secondes tant qu'une tâche tourne, signale une tâche bloquée et permet de l'annuler.
- Les fichiers apparaissent dans l'inbox une fois complets, déjà balisés. Au scan suivant l'audio entre dans la bibliothèque avec son artiste, son album et sa pochette, et le clip vidéo entre dans « Clips ».
- Le formulaire de réglages par défaut expose les dix clés de `config` (`mediaMode`, `audioFormat`, `videoFormat`, `playlist`, `embedThumbnail`, `embedMetadata`, `concurrency`, `retries`, `proxy`, `cookieFile`). Les enregistrer met à jour les valeurs du formulaire de téléchargement sans redémarrer le serveur.
- Les actions `info` et `search` restent accessibles par le lanceur JSON pour normaliser une URL ou chercher des candidats avant de télécharger.

## Règles et erreurs

- Un téléchargement qui dure ne bloque jamais la requête HTTP : `download` détache le processus et rend un identifiant.
- Une tâche est lue depuis ses fichiers, pas depuis la mémoire du serveur : un redémarrage pendant un téléchargement ne perd ni l'état ni le résultat.
- Une tâche dont le processus a disparu sans écrire de résultat est un échec explicite, jamais un `running` éternel.
- Au-delà de `concurrency` téléchargements actifs, `download` refuse avec `busy` et ne met rien en file.
- Une tâche vivante mais muette depuis longtemps reste `running` avec `stalled: true` : elle libère son créneau pour ne pas bloquer tout nouveau téléchargement, et `cancel` refuse de la signaler, car un pid silencieux peut déjà appartenir à un autre processus.
- Une playlist demandée continue après une entrée indisponible et son résultat liste les fichiers réellement écrits.
- `uv` absent, entrée invalide, codec inconnu et échec de yt-dlp remontent un message et un code stable ; le panneau affiche ce message tel quel. Le téléchargement et le post-traitement se font dans le dossier de la tâche, donc un échec ne laisse rien dans l'inbox.
- Seul le fichier fini est déplacé dans l'inbox ; le plugin ne supprime jamais un fichier de la bibliothèque.

## Hors périmètre

- Remplacer le fournisseur `acquisition` ou Lidarr : le plugin reste un outil de téléchargement manuel.
- Choisir les pistes ou un format par entrée à l'intérieur d'une playlist : `playlist` télécharge la playlist entière avec le format choisi pour le téléchargement.
- Modifier `packages/contract`, l'OpenAPI ou le schéma SQL.
- Résoudre les cookies, les DRM ou les comptes payants autrement que par un fichier de cookies fourni par l'utilisateur.
- Un aperçu `info` ou `search` dédié dans le panneau : ces actions restent accessibles par le lanceur JSON.
