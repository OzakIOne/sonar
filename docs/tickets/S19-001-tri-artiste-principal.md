# Ticket S19-001 — Trier par l'artiste principal, pas par le premier nom venu

Statut : fait. Correctif `b9dfe47a`. `pnpm check` vert (149 fichiers, 1134 tests), et les deux tests rougissent bien quand `MIN(a.name)` revient à la place de l'expression partagée.

## Objectif

Le tri `artist` d'une liste de pistes prend le plus petit nom parmi tous les crédits. Une piste dont le featuring s'appelle « Aaron » et dont l'artiste principal s'appelle « Zola » se range donc sous Aaron. Le tri doit suivre le crédit de rôle `primary` à la position la plus basse, puis la position la plus basse tous rôles confondus.

## Constat

- `apps/server-effect/src/library/read.ts` : les deux entrées `artist` et `-artist` de `TRACK_SORTS` utilisent `MIN(a.name)` sur `track_artists`.
- `apps/server-effect/src/library/query.ts` : `sortSql` duplique la même expression pour le tri de la console DSL.
- Le schéma porte l'information : `track_artists(track_id, artist_id, position, role)` avec `role` par défaut `primary`.

## Règles

- L'expression partagée vit dans `read.ts` et `query.ts` l'importe : une seule définition du tri artiste.
- L'expression retient le crédit `primary` de position minimale ; à défaut de crédit primaire, elle retient la position minimale.
- Le tri reste insensible à la casse et à l'ordre `ASC`/`DESC` demandé.
- Les autres tris ne changent pas.

## Critères d'acceptation

- Les fixtures de `apps/server-effect/src/http/library.test.ts` portent déjà le cas : « Soleil » est créditée principalement à Étienne (position 0) et en featuring à Nekfeu (position 1). `GET /api/v1/tracks?sort=artist` renvoie `Nuit Blanche` puis `Soleil`, et `sort=-artist` l'inverse.
- Le même tri par la console DSL (`POST /api/v1/query`, `artist:… sort:artist`) donne le même ordre.
- Sans le correctif, ces deux assertions échouent en renvoyant `Soleil` d'abord.
- `pnpm check` vert.

## Commande de vérification

```bash
pnpm exec vitest run apps/server-effect/src/http/library.test.ts apps/server-effect/src/http/query.test.ts
```

## Hors périmètre

- Le tri des albums et des artistes.
- La règle de tri par défaut des listes.
