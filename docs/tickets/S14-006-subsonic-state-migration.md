# Ticket S14-006 — Migration `10_subsonic_state` et dépôt d'état Subsonic

Statut : à faire. Porte à sens unique (migration SQL) : revue humaine requise avant activation en production ([ADR-0018](../adr/0018-subsonic-api.md)).

## Objectif

Ajouter la migration additive `10_subsonic_state`, mettre à jour `packages/contract/db/schema.sql`, vérifier la cascade de suppression de membre et exposer la couche repository pour les états Subsonic par compte et les radios internet.

## Hors périmètre

- Routes HTTP `/rest/*` (tickets S14-007 à S14-009).
- Modification de `/api/v1` ou `openapi.yaml`.

## Dépendances

- S14-002 (migration `9_subsonic_credentials`).

## Critères d'acceptation

1. `migrations.ts` ajoute `10_subsonic_state` (numéro strictement supérieur à `9`, idempotente) créant : `album_stars`, `artist_stars`, `track_ratings`, `album_ratings`, `artist_ratings`, `play_queues`, `play_queue_entries`, `bookmarks`, `internet_radio_stations`, et ajoutant `description TEXT` à `share_links` si absente.
2. Toutes les tables par compte référencent `users (id) ON DELETE CASCADE` et l'entité musicale (`tracks`, `albums`, `artists`) avec `ON DELETE CASCADE`.
3. `packages/contract/db/schema.sql` est aligné sur la migration.
4. `apps/server-effect/src/db/migrate.test.ts` couvre l'application sur base peuplée (sans perte de lignes existantes) et l'idempotence (double exécution).
5. `apps/server-effect/src/http/family.test.ts` étend `userColumns` et `seedPrivateRows` avec toutes les nouvelles tables par compte et prouve qu'elles sont nettoyées à la suppression d'un membre.
6. Dépôt `apps/server-effect/src/repositories/subsonic-state.ts` typé avec `Schema` et `Effect.fn`.

## Commande de vérification

```bash
pnpm --filter @sonar/server-effect test -- src/db/migrate.test.ts src/http/family.test.ts
```
