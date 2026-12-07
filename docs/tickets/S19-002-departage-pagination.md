# Ticket S19-002 — Donner un départage unique à chaque tri paginé

Statut : à faire.

## Objectif

Aucun `ORDER BY` de liste ne se termine par une colonne unique : `LIMIT`/`OFFSET` peut donc répéter ou sauter une piste quand deux lignes partagent la même clé de tri. Chaque tri doit finir par l'identifiant de la ligne triée.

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
- Sans le correctif, le test de recouvrement échoue sur au moins un tri.
- `pnpm check` vert.

## Commande de vérification

```bash
pnpm exec vitest run apps/server-effect/src/http/library.test.ts apps/server-effect/src/http/query.test.ts
```

## Hors périmètre

- La pagination par curseur.
- Le tri des résultats de recherche FTS.
