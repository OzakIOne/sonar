# Ticket S18-008 — Surface du plugin et persistance

Statut : fait. Correctif `d38b6690`. Revérifié le 7 décembre 2026 sur le code en place par trois relecteurs indépendants : `pnpm check` vert (148 fichiers, 1127 tests) et `pnpm conformance` à 55/55.

## Objectif

L'action `download` du plugin fonctionne, mais trois garanties annoncées par [S18-001](S18-001-streamrip-correctifs-audit.md) ne tiennent pas à la lecture du code : `repair` ne compte pas les lignes réellement supprimées, une panne de stockage sort en 500 non typé, et `redactConfig` ne rend pas la configuration effective.

## Constat

| # | Symptôme | Fichier |
| --- | --- | --- |
| 1 | `repaired += 1` compte l'appel de suppression, pas les lignes : `removeFailed` rend `Effect<void>` et jette `rowsAffected` | `plugin.ts:817`, `src/database.ts:61` |
| 2 | Les lignes `failed_downloads` écrites par Last.fm portent la requête de recherche comme `id` : `repair` la rejoue comme un identifiant de piste, donc ces lignes ne convergent jamais et `remaining` reste > 0 | `src/lastfm.ts:332` → `plugin.ts:813` |
| 3 | Une panne de stockage (`EACCES` sur `state.json`) échappe au canal typé et devient un défaut, que l'hôte rend en 500 `plugin_error` | `plugin.ts:239` |
| 4 | `redactConfig` reconstruit un sous-ensemble : il perd `filepaths`, `metadata`, `filters`, `requestsPerMinute`, `verifySsl`, `lowerQualityIfNotAvailable`, `sourceSubdirectories`, alors que `plugin.json:51` annonce « the effective config » | `plugin.ts:267` |
| 5 | Les chemins par défaut viennent de `import.meta.dirname` : ils pointent dans le chèque de sources (`…/sonar/data/plugins/streamrip/downloads`) et ignorent `SONAR_DATA_DIR`, alors que `src/cli.ts:80` utilise `~/StreamripDownloads`. Un serveur empaqueté télécharge dans son dossier d'installation | `plugin.ts:211` |
| 6 | Le runtime fait quatre `Effect.runPromise` par action (création de scope, construction de couche, exécution, fermeture) : l'interruption ne peut pas annuler le travail en cours, et une fermeture en échec masque l'erreur du corps | `src/runtime.ts:48`-`:55` |
| 7 | `database clear-downloads` et `remove-failed` impriment `undefined` : l'action rend `void` et `print` sérialise le vide | `src/cli.ts:550` |
| 8 | La migration renomme les lignes v0 en `downloads_v0_legacy` et ne les relit jamais, sans un mot de log : après mise à jour, `listDownloaded` est vide et toute la bibliothèque est retéléchargée | `src/database.ts:210` |

## Correctif attendu

1. `removeFailed` rend le nombre de lignes supprimées ; `repair` compte celles-là et le test doit distinguer 0 de 1.
2. Une ligne `failed_downloads` porte toujours un identifiant de média d'un fournisseur. Une piste Last.fm non résolue est rapportée dans `failures` de l'action, jamais écrite comme ligne d'échec ; `repair` signale les lignes non rejouables avec leur raison au lieu de les rejouer.
3. Un seul point de rattrapage typé par action : toute panne de stockage rend `{ error }`, jamais une exception.
4. `redactConfig` part de la configuration complète et masque champ par champ les secrets. Rien de non secret ne disparaît.
5. Les défauts viennent du dossier de données configuré (`SONAR_DATA_DIR` puis `XDG_DATA_HOME`) et le CLI partage la même base.
6. Une seule exécution par action : un programme `Effect.scoped` fourni en une fois, scope fermé par le runtime d'Effect.
7. Les commandes de base rendent `{ cleared: true }` ou `{ removed: n }`.
8. La migration logue le nombre de lignes mises en quarantaine et `database list` les expose.

## Hors périmètre

- Les handlers qui font encore le travail eux-mêmes (`configAction`, `fileAction`, `loginAction`) : extraction de services, ticket séparé.
- La garde de lecture de `rip file` sur les liens physiques (`nlink > 1`).

## Critères d'acceptation

1. `pnpm exec vitest run plugins/streamrip/src/plugin.test.ts plugins/streamrip/src/database.test.ts` vert, avec un test qui distingue `repaired: 0` de `repaired: 1`.
2. Un test de panne de stockage exige `{ error }` et aucune exception.
3. Un test exige que `redactConfig` conserve `filepaths` et `metadata` et masque les quatre secrets.
4. Un test exige que `repair` ne rejoue pas une ligne non rejouable et la compte dans `remaining`.
5. `pnpm exec tsc -p plugins/tsconfig.json --noEmit` sans erreur.

## Commande de vérification

```bash
pnpm exec vitest run plugins/streamrip/src/plugin.test.ts plugins/streamrip/src/database.test.ts plugins/streamrip/src/streamrip.test.ts
```
