# S20 — Plugin yt-dlp

Télécharger l'audio d'une URL que [yt-dlp](https://github.com/yt-dlp/yt-dlp) sait extraire, sans quitter sonar, et le retrouver dans la bibliothèque au scan suivant. Le plugin vit hors du serveur, dans `plugins/yt-dlp/`, et n'ajoute aucune route au contrat : ses actions passent par la surface plugins déjà livrée.

## Parcours

- J'ouvre `/plugins/yt-dlp` et lance `doctor`. La première réponse peut prendre une minute (téléchargement de l'interpréteur et de yt-dlp) ; elle indique les versions de Python et de yt-dlp, le chemin de `ffmpeg` et `ready`.
- Je cherche un morceau avec `search`, ou je colle une URL dans `download`. `info` me donne titre, artiste, album, durée et URL avant de télécharger.
- `download` répond immédiatement avec un `jobId`. `jobs` montre l'avancement en octets et en vitesse ; je peux annuler une tâche en cours.
- Le fichier apparaît dans l'inbox une fois complet, déjà balisé. Au scan suivant il entre dans la bibliothèque avec son artiste, son album et sa pochette.
- Quand la valeur par défaut ne me convient pas, je change le codec, la concurrence ou les cookies par `config`, sans redémarrer le serveur.

## Règles et erreurs

- Un téléchargement qui dure ne bloque jamais la requête HTTP : `download` détache le processus et rend un identifiant.
- Une tâche est lue depuis ses fichiers, pas depuis la mémoire du serveur : un redémarrage pendant un téléchargement ne perd ni l'état ni le résultat.
- Une tâche dont le processus a disparu sans écrire de résultat est un échec explicite, jamais un `running` éternel.
- Au-delà de `concurrency` téléchargements actifs, `download` refuse avec `busy` et ne met rien en file.
- Une tâche vivante mais muette depuis longtemps reste `running` avec `stalled: true` : elle libère son créneau pour ne pas bloquer tout nouveau téléchargement, et `cancel` refuse de la signaler, car un pid silencieux peut déjà appartenir à un autre processus.
- Une playlist demandée continue après une entrée indisponible et son résultat liste les fichiers réellement écrits.
- `uv` absent, entrée invalide, codec inconnu et échec de yt-dlp remontent un message et un code stable ; le téléchargement et le post-traitement se font dans le dossier de la tâche, donc un échec ne laisse rien dans l'inbox.
- Seul le fichier fini est déplacé dans l'inbox ; le plugin ne supprime jamais un fichier de la bibliothèque.

## Hors périmètre

- Remplacer le fournisseur `acquisition` ou Lidarr : le plugin reste un outil de téléchargement manuel.
- Télécharger une playlist entière par défaut, choisir un format par morceau dans l'interface, ou écrire de nouveaux écrans.
- Modifier `packages/contract`, l'OpenAPI ou le schéma SQL.
- Résoudre les cookies, les DRM ou les comptes payants autrement que par un fichier de cookies fourni par l'utilisateur.
