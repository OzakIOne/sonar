# Ticket S10-002 — Radio et pistes similaires (tags + co-occurrence)

Statut : fait. Prouvé par [`radio.test.ts`](../../apps/web/src/lib/radio.test.ts).

## Objectif

Ajouter `GET /api/v1/tracks/{trackId}/similar` dans le contrat OpenAPI, le client `@sonar/api-client`, le backend Effect (scoring tags effectifs + co-occurrence playlists + artistes) et l'action **Lancer la radio** dans le client web.

## Hors périmètre

- Recommandations externes ou embeddings audio.

## Dépendances

- [Spec P2-similar-radio](../spec/features/P2-similar-radio.md)

## Critères d'acceptation

1. `GET /api/v1/tracks/{trackId}/similar` déclaré dans `docs/spec/contract/openapi.yaml` et `scripts/check-contract.rb`, `@sonar/api-client` régénéré avec `api.tracks.similar`.
2. `apps/server-effect/src/library/similar.ts` calcule le score (tags effectifs ×3, co-occurrence playlists ×2, artistes ×1), exclut la piste source et hydrate les `Track`.
3. Action **Lancer la radio** dans `apps/web/src/effect-pages/track-list.ts` qui démarre la file `[seed, ...similar]` avec toast FR/EN.
4. Tests HTTP (`apps/server-effect/src/http/similar.test.ts`) vérifiant le classement tags > co-occurrence > artiste et les erreurs 401/404/422.

## Commande de vérification

```bash
pnpm fmt:check && pnpm lint && pnpm lint:effect && pnpm typecheck && pnpm test apps/server-effect/src/http/similar.test.ts apps/web/src/effect-pages/track-list.test.ts
```
