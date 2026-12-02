# Vérification de la mise à jour des favoris

Exercice du 2 décembre 2026 sur Effect, sans activation. La base active locale est restée en version 2. Aucun conteneur n'a été arrêté ni redémarré.

## Résultats

| Contrôle | Copie de la base locale | Base de test créée avec l'ancienne version |
| --- | --- | --- |
| Migrations au départ | 1 et 2 | 1 et 2 |
| Playlists avec `special:downloaded` | 0 | 6 |
| Vues avec `special:downloaded` | 0 | 6 |
| Nouvelle migration | `applied 3_track_favorites` | `applied 3_track_favorites` |
| Deuxième exécution | `database already up to date` | `database already up to date` |
| Intégrité et clés étrangères | `ok`, aucune violation | `ok`, aucune violation |
| Restauration depuis la sauvegarde intacte | identique à la base v2 | identique à la base v2 |

## Méthode

La base locale a été identifiée via le montage du serveur Compose. SQLite l'a ouverte avec `mode=ro` et `query_only`. L'API `backup()` de SQLite a produit un instantané cohérent dans un répertoire temporaire privé. La migration a visé une autre copie de cet instantané. Le CLI `node apps/server-effect/src/cli/migrate.ts` a reçu `SONAR_DB_PATH` et `SONAR_DATA_DIR` propres à cette copie.

Les empreintes des données et le schéma ont été comparés sur les copies. Les seules additions sont la table `track_favorites` vide, son index et la migration 3 dans le journal. Les expressions sauvegardées sont inchangées. Le contrôle final en lecture seule de la base active a retrouvé les migrations 1 et 2 uniquement.

La base de test a été créée avec le schéma et le CLI de l'ancienne version, pas à partir d'une base v3 rétrogradée. L'inventaire reconnaît la négation, les groupes et les variantes de casse ou de guillemets. Aucune valeur d'expression ni donnée utilisateur ne figure dans ce relevé.

## Avant activation

Refaire l'inventaire sur une nouvelle sauvegarde : le résultat ne vaut que pour la copie du 2 décembre. Suivre le [runbook](runbook.md#vérifier-la-mise-à-jour-qui-introduit-les-favoris) et faire approuver le contrat, la migration et l'activation par l'exploitant. Conserver une sauvegarde de la base migrée avant tout retour arrière pour ne pas perdre de favoris. La conformité Go n'a pas été vérifiée.
