# Vérification de la mise à jour des favoris

Deux exercices, sans activation décidée. Le 2 décembre 2026 sur une copie de la base alors en version 2 et sur une base de test créée avec l'ancienne version. Le 7 décembre 2026 sur une sauvegarde neuve de la base que monte `compose.yaml`.

## Exercice du 2 décembre 2026

La base active locale est restée en version 2. Aucun conteneur n'a été arrêté ni redémarré.

| Contrôle | Copie de la base locale | Base de test créée avec l'ancienne version |
| --- | --- | --- |
| Migrations au départ | 1 et 2 | 1 et 2 |
| Playlists avec `special:downloaded` | 0 | 6 |
| Vues avec `special:downloaded` | 0 | 6 |
| Nouvelle migration | `applied 3_track_favorites` | `applied 3_track_favorites` |
| Deuxième exécution | `database already up to date` | `database already up to date` |
| Intégrité et clés étrangères | `ok`, aucune violation | `ok`, aucune violation |
| Restauration depuis la sauvegarde intacte | identique à la base v2 | identique à la base v2 |

## Exercice du 7 décembre 2026

La base montée par `compose.yaml` (`./data/sonar.db`) est en version 6 depuis le 4 décembre : une exécution locale y a appliqué les migrations 3 à 6. L'inventaire et la restauration sont donc rejoués sur une sauvegarde neuve. La montée de la version 2 vers la 3 n'est plus rejouée à la main : le test `adds favorites on upgrade without rewriting saved expressions` la couvre en retirant la table et les lignes de journal à partir de 3 avant de relancer les migrations.

| Contrôle | Sauvegarde du 7 décembre |
| --- | --- |
| Migrations au départ | 1 à 6 |
| Playlists avec `special:downloaded` | 0 sur 1 |
| Vues avec `special:downloaded` | 0 sur 0 |
| Base active après l'exercice | empreinte SHA-256 inchangée |
| Restauration dans un répertoire isolé | `applied 8_social_rooms`, `applied 9_subsonic_credentials`, `applied 10_subsonic_state` |
| Deuxième exécution | `database already up to date` |
| Intégrité et clés étrangères | `ok`, aucune violation |
| Données après migration | 1 compte, 8 pistes, 1 playlist, 0 favori, 0 vue, expression inchangée |
| `apps/server-effect/src/db/migrate.test.ts` | 7 tests verts |
| `pnpm conformance` | `55/55 checks passed` |

## Méthode

La base locale a été identifiée via le montage du serveur Compose. SQLite l'a ouverte avec `mode=ro` et `query_only`. L'API `backup()` de SQLite a produit un instantané cohérent dans un répertoire temporaire privé. La migration a visé une autre copie de cet instantané. Le CLI `node apps/server-effect/src/cli/migrate.ts` a reçu `SONAR_DB_PATH` et `SONAR_DATA_DIR` propres à cette copie.

Les empreintes des données et le schéma ont été comparés sur les copies. Les seules additions sont la table `track_favorites` vide, son index et la migration 3 dans le journal. Les expressions sauvegardées sont inchangées. Le contrôle final en lecture seule de la base active a retrouvé les migrations 1 et 2 uniquement.

La base de test a été créée avec le schéma et le CLI de l'ancienne version, pas à partir d'une base v3 rétrogradée. L'inventaire reconnaît la négation, les groupes et les variantes de casse ou de guillemets. Aucune valeur d'expression ni donnée utilisateur ne figure dans ce relevé.

Le 7 décembre, l'instantané a été pris par la même API `backup()` sur `./data/sonar.db`, puis restauré dans un répertoire isolé. L'empreinte SHA-256 de la base active a été relevée avant et après l'exercice. L'inventaire a été joué sur la copie, jamais sur la base active.

## Avant activation

L'inventaire ne vaut que pour la sauvegarde du jour : le rejouer sur la base de chaque instance avant de la redémarrer, en suivant le [runbook](runbook.md#vérifier-la-mise-à-jour-qui-introduit-les-favoris).

La migration n'ajoute que la table `track_favorites` et son index, et le test de régression prouve que les expressions `special:downloaded` sauvegardées y survivent. Une telle expression n'est plus évaluable : elle répond `422 invalid_query` avec la position du prédicat, donc une playlist concernée cesse de se résoudre sans jamais être vidée en silence. C'est cette rupture, et non la migration, qu'il faut faire approuver.

Il n'existe pas d'indicateur d'activation : la mise en service se produit au redémarrage du serveur qui applique les migrations. Faire approuver ce redémarrage par l'exploitant sur chaque instance, après l'inventaire. Conserver une sauvegarde de la base migrée avant tout retour arrière pour ne pas perdre de favoris.
