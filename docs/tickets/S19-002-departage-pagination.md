# Ticket S19-002 — Donner un départage unique à chaque tri paginé

Statut : fait. Correctif `e71b72cd`. `pnpm check` vert (150 fichiers, 1140 tests).

## Objectif

Aucun `ORDER BY` de liste ne se termine par une colonne unique : SQLite ne promet alors aucun ordre entre deux lignes de même clé, si bien que rien ne garantit à `LIMIT`/`OFFSET` de répéter ni de sauter une piste. Chaque tri doit finir par l'identifiant de la ligne triée.

## Constat

- `apps/server-effect/src/library/read.ts` : les clauses de `ARTIST_SORTS`, `ALBUM_SORTS` et `TRACK_SORTS` sont rendues telles quelles par `sortClause`, sans départage.
- `apps/server-effect/src/library/query.ts` : `sortSql` alimente `ORDER BY ${sortSpec.clause}` de la console DSL, sans départage non plus.
- Les listes d'artistes et d'albums paginent en mémoire après une requête non bornée ; seules les pistes sont paginées en SQL, mais les trois tris doivent rester stables.

## Règles

- Le départage est ajouté par le constructeur de clause, pas recopié dans chaque entrée de tri.
- Chaque table reçoit son alias : `t.id` pour les pistes, `al.id` pour les albums, `a.id` pour les artistes.
- Le départage est toujours `ASC`, quel que soit le sens demandé, pour garder un ordre total stable.

## Critères d'acceptation

- Un test insère quarante pistes partageant `added_at` et vérifie que deux pages successives, tous tris confondus (`addedAt`, `-addedAt`, `playCount`, `title`), ne se recouvrent pas et couvrent toutes les pistes.
- Un test vérifie que la console DSL rend le même ordre sur deux appels identiques avec un tri non unique.
- Un test unitaire de `sortClause` vérifie que chaque clause rendue finit par la colonne unique, y compris quand le tri demandé est descendant et quand le repli s'applique. C'est ce test qui rougit sans le correctif.
- `pnpm check` vert.

## Écart constaté à la clôture

Le critère « le test de recouvrement échoue sans correctif » était faux : deux pages d'une même requête passent par le même plan, et SQLite rend les égalités dans l'ordre du rowid, donc le recouvrement ne se produit pas. Mesuré en neutralisant `withTieBreak` : `library.test.ts` et `query.test.ts` restent verts. Le test de recouvrement est conservé comme filet (il couvre l'ordre total de bout en bout), et la preuve du rouge est portée par le test unitaire de la clause, qui échoue bien sur trois assertions. La garantie apportée n'est donc pas un bogue réparé mais un ordre total explicite, que SQLite ne promet pas sans colonne unique.

## Commande de vérification

```bash
pnpm exec vitest run apps/server-effect/src/library/sort-clause.test.ts apps/server-effect/src/http/library.test.ts apps/server-effect/src/http/query.test.ts
```

## Hors périmètre

- La pagination par curseur.
- Le tri des résultats de recherche FTS.
