# ADR-0031 — Chemins configurables et dossiers de bibliothèque indexés sur place

Statut : accepté le 19 décembre 2026. Porte à double sens : la table `server_settings` est additive (migration `16_server_settings`, retour arrière qui la supprime), et un dossier retiré laisse ses pistes en base, marquées absentes.

## Contexte

Sonar ne lit qu'un dossier, l'inbox, et recopie chaque fichier dans l'arbre géré (`SONAR_LIBRARY_DIR`). Les deux chemins viennent de l'environnement et ne changent qu'au redémarrage. Une collection répartie sur plusieurs disques (`F:\Musique` et `G:\Musique` sous Windows, `/Volumes/A` et `/Volumes/B` sous macOS, `/mnt/a` et `/mnt/b` sous Linux) devait être recopiée dans l'inbox, ce qui double l'espace disque et casse l'organisation du propriétaire.

## Décision

1. **Dossiers de bibliothèque** : une liste de dossiers lus **sur place**. Le scan les parcourt avec l'inbox ; une piste trouvée dans un dossier garde son chemin (`path = source_path`), sans lien, copie ni renommage. Sonar n'écrit jamais dans ces dossiers.
2. **Inbox et arbre géré inchangés** : les téléchargements (plugins, acquisition) arrivent dans l'inbox, puis le scan les range dans l'arbre géré, comme avant.
3. **Réglages en base, environnement prioritaire** : table `server_settings (key, value, updated_at)`. Le chemin effectif est la variable d'environnement si elle est définie, sinon la valeur en base, sinon la valeur par défaut. Une variable définie **verrouille** le champ : l'interface l'affiche en lecture seule et `PUT` répond `409 path_pinned`. Variables : `SONAR_INBOX_DIR`, `SONAR_LIBRARY_DIR` et la nouvelle `SONAR_LIBRARY_FOLDERS`, découpée par le séparateur de `PATH` de l'OS (`;` sous Windows, `:` ailleurs).
4. **Disque absent** : un dossier illisible n'arrête pas le scan. Ses pistes ne sont plus vues, donc marquées `missing`, comme un fichier supprimé de l'inbox : tags, playlists, favoris et statistiques sont conservés, et le scan suivant les restaure quand le disque revient. Retirer un dossier de la liste a le même effet ; aucune purge n'est automatique. Les pistes `missing` restent masquées des listes, mais leur nombre est affiché (accueil, réglages) pour qu'un disque débranché ne passe pas pour une perte.
5. **Plugins** : le contexte d'action reçoit `inboxDir`, le chemin effectif. Les plugins n'ont plus à lire `SONAR_INBOX_DIR` eux-mêmes.
6. **Chemins portables** : la comparaison « est dans » passe par `path.relative`, qui gère les séparateurs et lettres de lecteur Windows.

## Conséquences

- Le propriétaire peut faire lire au serveur n'importe quel dossier accessible au processus. La route `PUT /library/paths` est réservée au propriétaire et passe une revue humaine ; elle refuse un chemin relatif, inexistant, qui n'est pas un dossier, ou qui chevauche l'inbox, l'arbre géré ou un autre dossier.
- En conteneur, un disque supplémentaire est un volume monté en lecture seule (`/mnt/f/Musique:/music/f:ro`), puis déclaré comme dossier.
- Les défauts de l'inbox et de l'arbre géré dérivent de `SONAR_DATA_DIR` (`<data>/inbox`, `<data>/library`) ; l'image Docker ne définit plus `SONAR_INBOX_DIR` ni `SONAR_LIBRARY_DIR`, sinon ces champs seraient figés pour tout le monde. Une variable vide compte comme absente.
- Les vidéos restent alimentées par l'inbox seule.
- Changer l'inbox ou l'arbre géré ne déplace aucun fichier existant : les pistes déjà rangées gardent leur chemin.

## Alternatives écartées

- **Plusieurs arbres gérés** : sonar copierait ou renommerait les fichiers du propriétaire sur chaque disque ; trop intrusif pour une collection déjà rangée.
- **Plusieurs inbox** : chaque fichier serait recopié dans l'arbre géré, ce qui double l'espace utilisé.
- **Configuration uniquement par l'environnement** : impose un redémarrage et l'édition du `compose.yaml` pour ajouter un disque.
- **Supprimer les pistes d'un disque absent** : un disque débranché effacerait tags et playlists.
