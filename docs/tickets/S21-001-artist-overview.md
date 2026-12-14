# Ticket S21-001 — Agréger la page artiste côté serveur

Statut : à faire.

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
