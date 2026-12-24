# ADR-0036 — Couper une piste par des bornes, sans toucher au fichier

Statut : accepté le 24 décembre 2026. Porte à double sens : la migration `22_track_trim` est réversible ; le retour en arrière efface les bornes, jamais un fichier.

## Contexte

Un fichier importé porte souvent du silence, un discours ou un générique au début ou à la fin : un clip YouTube, un enregistrement live, un rip de vinyle. On veut couper les X premières ou dernières secondes depuis le navigateur.

Le fichier de la bibliothèque n'est pas à nous seuls : la bibliothèque gérée le relie par hardlink à sa source ([ADR-0005](0005-managed-library-hardlink.md)), et AGENTS.md interdit toute perte de données. Réécrire le fichier casserait le lien, changerait le `content_hash` et obligerait à garder un original de côté.

Le cas yt-dlp est différent : le fichier n'existe pas encore, et yt-dlp sait déjà ne télécharger qu'une plage (`download_ranges`) ou retirer les segments non musicaux signalés par SponsorBlock.

## Décision

1. Une piste porte deux bornes optionnelles, `trim_start_ms` et `trim_end_ms`. Le fichier n'est jamais modifié.
2. Le serveur applique les bornes partout où il rend de l'audio : stream web, stream Subsonic, cache de transcodage. Il sert alors un fichier coupé par ffmpeg (`-ss`/`-to`), mis en cache, dont l'etag inclut les bornes. La durée annoncée est la durée coupée.
3. Le téléchargement d'origine (export, `download` Subsonic) rend le fichier intact.
4. Seul le propriétaire du serveur modifie les bornes : elles s'appliquent à tous les comptes.
5. L'éditeur affiche une forme d'onde calculée une fois par le serveur avec ffmpeg et mise en cache, jamais décodée dans le navigateur.
6. Le plugin yt-dlp coupe à la source : une plage pour une vidéo seule, SponsorBlock `music_offtopic` sur demande. Le fichier produit est déjà coupé et n'a pas de bornes.

## Conséquences

- Une piste coupée coûte un passage ffmpeg au premier stream, puis rien tant que les bornes et le fichier ne changent pas.
- Si le `content_hash` change au scan, les bornes sont effacées : elles décrivaient un autre audio.
- La loudness reste mesurée sur le fichier entier. L'écart est négligeable quand on coupe du silence, et mesurable mais toléré quand on coupe une intro parlée.
- SponsorBlock envoie l'identifiant de la vidéo à `sponsor.ajay.app`. L'option est désactivée par défaut et le panneau le dit.

## Alternatives écartées

- **Réécrire le fichier avec ffmpeg et garder un `.orig`** : casse le hardlink, double l'espace disque et transforme une retouche en opération de sauvegarde.
- **Bornes appliquées par le client** : les clients Subsonic les ignoreraient, et le lecteur web devrait gérer seek, gapless et crossfade autour de bornes invisibles.
- **Bornes par compte** : stream, cache et Subsonic deviendraient propres à chaque compte pour un besoin qui porte sur le fichier.
- **Forme d'onde dans le navigateur** : décoder un FLAC de 80 Mo sur mobile, alors que le serveur a déjà ffmpeg.
