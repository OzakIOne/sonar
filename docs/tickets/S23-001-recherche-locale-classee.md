# Ticket S23-001 — Recherche locale classée, par préfixe et avec les tags

Statut : fait. Vérifié par `pnpm check` et `pnpm conformance` (59/59).

## Objectif

Rendre `GET /api/v1/search` pertinent selon [S23](../spec/features/S23-unified-search.md) : index plein texte pour albums et artistes, préfixe sur le dernier mot, classement `bm25`, tags réels et meilleur résultat.

## Critères d'acceptation

1. Migration `15_search_index` additive (`albums_fts`, `artists_fts`, déclencheurs, remplissage), recopiée dans `packages/contract/db/schema.sql`, annulable par `db:rollback`.
2. « beyonce » trouve « Beyoncé » ; « daft pu » trouve « Daft Punk » pour les pistes, albums et artistes.
3. Sans `sort`, chaque liste de `/search` est classée par `bm25` puis par identifiant.
4. `tags` reprend la recherche nom, slug et alias de `/tags`, sans tag masqué.
5. `topResult` suit l'ordre artiste exact, album exact, première piste, puis premier album, artiste ou tag ; contrat mis à jour et `@sonar/api-client` régénéré.
6. La recherche quitte `library/read.ts` pour `library/search.ts` ; la baseline de longueur de `read.ts` baisse.

## Vérification

```sh
pnpm exec vitest --run apps/server-effect/src/library/search.test.ts apps/server-effect/src/db/migrate.test.ts
pnpm check
pnpm conformance
```
