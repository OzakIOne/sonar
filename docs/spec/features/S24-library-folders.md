# S24. Chemins configurables et dossiers de bibliothèque

Statut : spécifié le 19 décembre 2026, livré par [S24-001](../../tickets/S24-001-dossiers-de-bibliotheque.md). Décision : [ADR-0031](../../adr/0031-dossiers-de-bibliotheque.md).

## Parcours

Ma musique est sur deux disques, `F:\Musique` et `G:\Musique`. Dans **Réglages → Bibliothèque**, j'ajoute les deux dossiers et j'enregistre. Le scan suivant indexe leurs fichiers sans les déplacer. Je débranche le disque G et je relance un scan : ses pistes disparaissent des listes mais gardent leurs tags et leurs places dans mes playlists ; elles reviennent quand je rebranche le disque. Sur la même page, je change le dossier où arrivent les téléchargements (inbox) et celui de l'arbre géré. Un champ fixé par une variable d'environnement est affiché verrouillé.

## Décisions

- **Route** `GET /api/v1/library/paths` (propriétaire) : `{ inboxDir, libraryDir, folders: [{ path, available, missingTracks }], pinned: { inboxDir, libraryDir, folders } }`. `available` vaut `true` si le dossier existe et se lit ; `missingTracks` compte ses pistes `missing`. `GET /library/stats` expose `missingTracks`, le total des pistes masquées, à tout compte connecté.
- **Route** `PUT /api/v1/library/paths` (propriétaire, CSRF) : corps `{ inboxDir?, libraryDir?, folders? }`. Un champ absent est laissé tel quel. Réponse : le même objet que `GET`. Ne lance pas de scan ; le client propose « Scanner maintenant ».
- **Validation** : chemin absolu ; `inboxDir` et `libraryDir` sont créés au besoin ; chaque dossier doit exister et être un dossier ; aucun chemin ne peut en contenir un autre ni être égal à un autre (inbox, arbre géré, dossiers). Doublons retirés, au plus 32 dossiers.
- **Stockage** : table `server_settings`, clés `inbox_dir`, `library_dir`, `library_folders` (tableau JSON). Migration `16_server_settings` réversible.
- **Priorité** : variable d'environnement, puis base, puis défaut (`./data/inbox`, `./data/library`, aucun dossier). `SONAR_LIBRARY_FOLDERS` est découpée par `;` sous Windows et `:` ailleurs.
- **Scan** : l'inbox est rangée dans l'arbre géré comme avant ; chaque fichier audio d'un dossier est indexé avec `path = source_path = fichier`. Un dossier illisible est ignoré sans échec ; ses pistes deviennent `missing` et reviennent au scan suivant où il est lisible. Le dédoublonnage par empreinte s'applique à toutes les sources.
- **Plugins** : `context.inboxDir` donne l'inbox effective ; `streamrip` et `yt-dlp` y téléchargent par défaut.

## Erreurs et états

- Chemin relatif, vide ou contenant un octet nul : `422 invalid_path`.
- Dossier inexistant ou qui n'est pas un dossier : `422 path_not_found`.
- Chevauchement : `422 path_overlap`.
- Champ verrouillé par l'environnement : `409 path_pinned`.
- Non-propriétaire : `403`.
- Web : un dossier indisponible porte « Indisponible · N pistes masquées » ; l'accueil affiche « N pistes masquées : … un disque est sans doute débranché » tant que `missingTracks > 0` ; un champ verrouillé porte « Fixé par l'environnement ».

## Hors périmètre

- Purger les pistes d'un dossier retiré.
- Surveiller les dossiers en continu (le scan reste manuel ou déclenché par un plugin).
- Ranger des vidéos hors de l'inbox.
