# Ticket S21-002 — Suivre un artiste et lire ses sorties par Lidarr

Statut : fait. Révision jj `vqolwsrt` ; prouvé par `artist-follow.test.ts` contre un faux Lidarr HTTP (ajout sans surveillance d'album, membre sans écriture, Lidarr injoignable, sorties filtrées et possédées, 503 sans configuration), `migrate.test.ts` et `family.test.ts` (suppression d'un membre).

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

## Preuve

`pnpm check` vert le 14 décembre 2026 (lint:effect:ast, test:effect:ast, fmt:check, check:contract, lint+typecheck, test) et `pnpm conformance` : 57/57 checks passed, dont « artists: overview aggregates the local library » et « artists: follow, list, unfollow and releases without Lidarr ».

Correctifs de revue (`5584ea69`, `57977578`) : homonymes Lidarr → `lidarr: "ambiguous"` sans ajout, et sorties ignorées ; une sortie par artiste local correspondant ; contrat 1.3.0 et `@sonar/api-client` régénéré. `artist-follow.test.ts` couvre le terme `lidarr:<mbid>`, deux artistes de même nom, une réponse indécodable (`unavailable`) et `pastDays`/`futureDays` non entiers ou hors bornes (`422`). `migrate.test.ts` annule 13 puis 12 avec `db:rollback` et les rejoue. `pnpm check` vert après la revue indépendante (lint:effect:ast, test:effect:ast, fmt:check, check:contract, lint+typecheck, test : 183 fichiers, 1281 tests) et `pnpm conformance` : 59/59 checks passed, le 14 décembre 2026.
