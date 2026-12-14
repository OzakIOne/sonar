# P9. Dossiers de playlists

Statut : implémenté (contrat 1.3.0, migration `13_playlist_folders`). Ticket : [S22-001](../../tickets/S22-001-playlist-folders.md).

## Parcours

Sur la page **Playlists**, un compte range ses playlists dans des dossiers : il crée un dossier, le renomme, le supprime, le monte ou le descend dans la liste, et le replie ou le déplie. Depuis le menu **⋯** d'une playlist, **Déplacer vers un dossier** la range dans un dossier ou la ramène à la racine. Toutes les playlists sont concernées : manuelles, automatiques, hybrides et gelées.

## Décisions

- **Un seul niveau.** Un dossier contient des playlists, jamais d'autre dossier. Une hiérarchie arbitraire demanderait un arbre ARIA, un contrôle de cycle et un affichage en retrait que la barre latérale et le sélecteur ne savent pas montrer lisiblement. Un `parentId` facultatif pourra s'ajouter plus tard sans casser le contrat ; l'inverse serait une porte à sens unique.
- **Une playlist appartient à au plus un dossier.** `folderId` vaut l'identifiant du dossier ou `null` (racine). Pas de playlist dans deux dossiers, pas de raccourci.
- **Supprimer un dossier ne supprime jamais une playlist.** Ses playlists reviennent à la racine dans la même instruction (`ON DELETE SET NULL`). Leur contenu, leur règle, leur mode et leur date de modification ne changent pas.
- **Ordre des dossiers.** Chaque dossier porte une `position` (nombre réel). La liste suit `position`, puis la date de création, puis l'identifiant. Un dossier créé sans position se place après le dernier. **Monter** et **Descendre** écrivent une position entre les deux voisins, comme le [réordonnancement de playlist](P2-playlist-order.md) ; si aucun rang distinct n'existe entre eux, l'interface annonce que le déplacement est indisponible au lieu de réécrire les autres dossiers.
- **Ordre des playlists dans un dossier.** Le tri de la liste des playlists (par défaut `-updatedAt`) s'applique à l'intérieur de chaque dossier. Pas d'ordre manuel des playlists dans un dossier.
- **Déplacer une playlist** passe par `PATCH /playlists/{playlistId}` avec `folderId`. Comme toute modification de métadonnées, ce déplacement met à jour `updatedAt`.
- **Noms.** 1 à 200 caractères après suppression des espaces de bord. Deux dossiers peuvent porter le même nom, comme deux playlists.

## Comptes famille

Les dossiers sont privés à leur propriétaire, comme les playlists ([A2](A2-family-accounts.md), [ADR-0017](../../adr/0017-family-accounts.md)) :

- Chaque compte, propriétaire ou membre, ne lit et ne modifie que ses dossiers. Le dossier d'un autre compte répond `404 playlist_folder_not_found`, sans révéler son existence.
- Ranger une playlist dans le dossier d'un autre compte répond `404 playlist_folder_not_found` et ne modifie rien.
- Supprimer un membre supprime ses dossiers avec ses playlists (`ON DELETE CASCADE` sur `owner_id`).

## Surface HTTP (contrat 1.3.0, additif)

| Opération | Réponse |
| --- | --- |
| `GET /api/v1/playlist-folders` | `200 PlaylistFolderList`, dossiers du compte dans l'ordre ci-dessus |
| `POST /api/v1/playlist-folders` (CSRF) | `201 PlaylistFolder` ; corps `{name, position?}` |
| `GET /api/v1/playlist-folders/{folderId}` | `200 PlaylistFolder` |
| `PATCH /api/v1/playlist-folders/{folderId}` (CSRF) | `200 PlaylistFolder` ; corps `{name?, position?}`, au moins un champ |
| `DELETE /api/v1/playlist-folders/{folderId}` (CSRF) | `204` ; les playlists du dossier reviennent à la racine |

- `PlaylistFolder` = `{id, ownerId, name, position, playlistCount, createdAt, updatedAt}`. `playlistCount` est calculé.
- `Playlist` gagne `folderId` (`Uuid | null`), toujours émis par le serveur. `CreatePlaylistRequest` et `UpdatePlaylistRequest` acceptent `folderId` facultatif ; `null` ramène à la racine.
- Erreurs : corps invalide `422 invalid_body`, dossier inconnu ou d'un autre compte `404 playlist_folder_not_found`, sans session `401`, sans CSRF `403 csrf_missing`.

## Base

Migration `13_playlist_folders`, additive : table `playlist_folders (id, owner_id, name, position, created_at, updated_at)` et colonne nullable `playlists.folder_id REFERENCES playlist_folders (id) ON DELETE SET NULL`. Aucune ligne existante n'est réécrite : toutes les playlists démarrent à la racine. Le retour arrière, `pnpm --filter @sonar/server-effect db:rollback` quand `13_playlist_folders` est la dernière migration appliquée, supprime l'index `playlists_folder`, la colonne `playlists.folder_id`, puis l'index et la table `playlist_folders` : les playlists restent, mais tous les dossiers et le rangement sont perdus. Faites une [sauvegarde](../../runbook.md#sauvegarde) juste avant ; la procédure est dans [le runbook](../../runbook.md#revenir-sur-une-migration) et le [test de migration](../../../apps/server-effect/src/db/migrate.test.ts) l'exerce sur une base peuplée. La migration vérifie l'existence de la table et de la colonne : une base neuve les reçoit déjà de `schema.sql` par `1_initial_schema`.

Le numéro 12 est réservé à `12_artist_follows`, livré en parallèle. Le migrateur Effect tolère les trous (7 manque déjà) et joue les migrations par identifiant croissant ; il ignore en revanche toute migration de numéro inférieur à la dernière appliquée. Les deux doivent donc arriver dans la même version : une base qui aurait déjà joué 13 sans 12 ne jouerait jamais 12.

## Interface web

- Page **Playlists** : bouton **Nouveau dossier** à côté de la création de playlist. Chaque dossier est une section dont l'en-tête est un bouton à `aria-expanded` qui replie ou déplie sa grille, suivi des actions **Renommer**, **Monter**, **Descendre** et **Supprimer**. Les playlists sans dossier suivent sous **Sans dossier**. Tout se fait au clavier (Tab, Entrée, Espace, Échap pour annuler un renommage).
- La suppression demande confirmation et rappelle que les playlists reviennent à la racine.
- Page d'une playlist : l'entrée **Déplacer vers un dossier** du menu **⋯** charge les dossiers du compte et ouvre un choix (avec **Aucun dossier**, qui ramène à la racine) ; **Échap** annule.
- Le sélecteur **Ajouter à une playlist** et l'accueil gardent leur liste plate des playlists récentes.

## Hors périmètre

- Sous-dossiers, glisser-déposer, ordre manuel des playlists dans un dossier, filtre `folderId` sur `GET /playlists`.
- Dossiers dans l'export JSON et dans l'API Subsonic : `getPlaylists` reste une liste plate, aucune méthode Subsonic ne décrit de dossier, donc `apps/server-effect/src/subsonic` ne change pas.
- La page Playlists regroupe les playlists déjà chargées (pages de 50) ; un dossier dont les playlists ne sont pas encore chargées affiche son compteur et le bouton **Charger plus** reste le moyen de voir la suite.
