# Ticket S10-004 — Liens de partage public avec métadonnées Open Graph

Statut : fait. Prouvé par [`shares.test.ts`](../../apps/server-effect/src/http/shares.test.ts) et `packages/web-e2e/test/public-share.test.ts`.

## Objectif

Implémenter la création/révocation de liens de partage public pour titre, album et playlist, l'API publique JSON, la page HTML SSR avec balises Open Graph, la migration `5_share_links` et les actions **Partager** côté client.

## Hors périmètre

- Streaming audio anonyme depuis la page publique.

## Dépendances

- [Spec P2-public-shares](../spec/features/P2-public-shares.md)

## Critères d'acceptation

1. Contrat OpenAPI (`POST/GET /api/v1/shares`, `DELETE /api/v1/shares/{shareId}`, `GET /api/v1/public/shares/{token}`, `GET /share/{token}`), `schema.sql`, `check-contract.rb` et `@sonar/api-client` à jour.
2. Migration `5_share_links` idempotente testée dans `migrate.test.ts`.
3. `apps/server-effect/src/http/share-routes.ts` et `apps/server-effect/src/repositories/shares.ts` servent l'API et la page HTML Open Graph avec échappement HTML strict.
4. Actions **Partager** côté web (`track-list.ts`, `album-detail.ts`, `playlist-detail.ts`) + proxy Vite `/share/`.
5. Tests HTTP (`shares.test.ts`) et E2E Chromium (`public-share.spec.ts`) vérifiant l'accès public sans cookies et les balises Open Graph.

## Commande de vérification

```bash
pnpm check && pnpm conformance
```
