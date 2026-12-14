# Ticket S21-002 — Suivre un artiste et lire ses sorties par Lidarr

Statut : à faire.

## Objectif

Enregistrer le suivi d'un artiste par compte et lister les sorties récentes et à venir des artistes suivis à partir de Lidarr, selon [P9-artist-follow](../spec/features/P9-artist-follow.md).

## Critères d'acceptation

1. Migration `12_artist_follows` additive, recopiée dans `packages/contract/db/schema.sql`.
2. `PUT`/`DELETE /api/v1/artists/{artistId}/follow` sont idempotents, protégés par CSRF, et propres au compte.
3. Le propriétaire qui suit un artiste absent de Lidarr l'y ajoute avec `addOptions.monitor: "none"`, `monitorNewItems: "none"` et sans recherche ; un artiste présent n'est pas modifié ; un membre ne touche pas Lidarr.
4. Lidarr injoignable ne bloque pas le suivi (`lidarr: "unavailable"`).
5. `GET /api/v1/artist-follows/releases` rend `503 provider_unavailable` sans Lidarr, sinon les sorties des seuls artistes suivis, marquées `upcoming` et `owned`.
6. Les appels Lidarr passent par le client existant de `acquisition/lidarr.ts`, testé par un faux serveur HTTP.

## Vérification

```sh
pnpm exec vitest --run apps/server-effect/src/http/artist-follow.test.ts apps/server-effect/src/acquisition/lidarr.test.ts apps/server-effect/src/db/migrate.test.ts
pnpm check
pnpm conformance
```
