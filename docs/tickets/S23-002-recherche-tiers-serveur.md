# Ticket S23-002 — Recherche tiers Deezer et MusicBrainz côté serveur

Statut : fait. Vérifié par `pnpm check` et `pnpm conformance` (59/59).

## Objectif

Ajouter `GET /api/v1/search/remote` derrière l'interface `SearchProvider` de l'[ADR-0030](../adr/0030-recherche-tiers.md), selon [S23](../spec/features/S23-unified-search.md).

## Critères d'acceptation

1. `SearchProvider` dans `apps/server-effect/src/search/`, avec un module par service (`deezer.ts`, `musicbrainz.ts`), chacun décodé par `Schema`.
2. Configuration `SONAR_SEARCH_PROVIDERS`, `SONAR_DEEZER_API_URL`, `SONAR_MUSICBRAINZ_API_URL`, `SONAR_MUSICBRAINZ_CONTACT` ; aucun hôte codé en dur hors des valeurs par défaut.
3. `ownedId` par ISRC puis titre et artiste normalisés ; `acquisition` vers `streamrip` (plugin chargé avec `download`) ou `lidarr` (configuré), sinon `null`.
4. Cache de 10 minutes, au plus 500 entrées ; MusicBrainz espacé d'une seconde.
5. Fournisseur désactivé, injoignable, hors délai ou indécodable : `503 provider_unavailable` ; paramètres invalides : `422`.
6. Contrat OpenAPI, liste gelée de `scripts/check-contract.rb` et `@sonar/api-client` mis à jour.

## Vérification

```sh
pnpm exec vitest --run apps/server-effect/src/search/remote-search.test.ts
pnpm check
pnpm conformance
```
