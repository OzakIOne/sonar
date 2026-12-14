# Ticket S21-001 — Agréger la page artiste côté serveur

Statut : fait. Révisions jj `wqzvkuxp` (contrat 1.3.0, client) et `qkotpysv` (agrégat, table de suivi) ; prouvé par `artist-overview.test.ts` (statistiques, isolation entre comptes, groupes, artistes proches, 404) et la conformité.

## Objectif

Servir `GET /api/v1/artists/{artistId}/overview` selon [P9-artist-page](../spec/features/P9-artist-page.md) : statistiques du compte, morceaux les plus écoutés, discographie par type de sortie, « apparaît sur », artistes proches et état de suivi.

## Critères d'acceptation

1. Le contrat passe en `1.3.0` avec la route et les schémas `ArtistOverview`, `ArtistStats`, `ArtistDiscography`, `RelatedArtist` ; changement additif seulement, `GET /openapi.json` identique au fichier gelé.
2. Les écoutes d'un autre compte ne changent ni `playCount`, ni les morceaux les plus écoutés, ni `coListenDays`.
3. Un single, un EP, une compilation et un album où l'artiste n'est crédité que sur une piste tombent dans leur groupe.
4. Les artistes proches excluent l'artiste lui-même, les tags cachés et les scores nuls.
5. `@sonar/api-client` expose `library.artistOverview` et un schéma Effect compatible avec le type généré.
6. Aucune requête SQL dans le handler.

## Vérification

```sh
pnpm exec vitest --run apps/server-effect/src/http/artist-overview.test.ts
pnpm check
pnpm conformance
```

## Preuve

`pnpm check` vert le 14 décembre 2026 (lint:effect:ast, test:effect:ast, fmt:check, check:contract, lint+typecheck, test) et `pnpm conformance` : 57/57 checks passed, dont « artists: overview aggregates the local library » et « artists: follow, list, unfollow and releases without Lidarr ».

Correctifs de revue (`8aab46b7`) : les artistes proches partent des 10 tags visibles les plus spécifiques et des co-écoutes des 365 derniers jours, limitées aux jours où l'artiste a été écouté ; les statistiques d'en-tête excluent les pistes manquantes. `artist-overview.test.ts` prouve qu'un tag large et une co-écoute de plus d'un an n'entrent pas, et échoue sur l'ancienne requête. `pnpm check` vert après la revue indépendante (lint:effect:ast, test:effect:ast, fmt:check, check:contract, lint+typecheck, test : 183 fichiers, 1281 tests) et `pnpm conformance` : 59/59 checks passed, le 14 décembre 2026.
