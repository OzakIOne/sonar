# S38-001. Vue graphe des relations de tags

Statut : fait. Règles : [S38](../spec/features/S38-graphe-des-tags.md).

## Objectif

Offrir sur `/tags` une vue graphe interactive (façon graphe Obsidian) combinant la hiérarchie parent/enfant, les co-occurrences entre tags sur les pistes, et un mode focus local qui déplie artistes et pistes autour d'un tag.

## Travail

1. Contrat : ajouter `GET /api/v1/tags/graph` (`getTagGraph`) et les schémas `TagGraph`, `TagGraphNode`, `TagParentEdge`, `TagCooccurrenceEdge` dans `docs/spec/contract/openapi.yaml`, mettre à jour `scripts/check-contract.rb`, le glossaire et le domaine, puis régénérer `@sonar/api-client` et exposer `api.tags.graph`.
2. Serveur : ajouter `apps/server-effect/src/repositories/tag-graph.ts` et la route `GET /api/v1/tags/graph` dans `apps/server-effect/src/http/tag-routes.ts` (protégée par `requireReader`). Ajouter tests serveur et conformité.
3. Client, moteur de graphe : un module pur `apps/web/src/lib/tag-graph-layout.ts` pour la projection des nœuds/arêtes (vue globale + focus local avec artistes et pistes) et la simulation de forces déterministe sans dépendance tierce.
4. Client, interface : ajouter le basculeur Liste / Graphe dans `/tags` (`?view=graph&tag=<id>`), le canevas interactif (pan, zoom, glisser de nœud, filtres facettes/co-occurrences, focus local, clic artiste → page artiste, clic piste → lecture, panneau inspecteur) dans des modules dédiés sous `apps/web/src/effect-pages/`, avec tout le texte dans l'i18n FR/EN.

## Critères d'acceptation

- `GET /api/v1/tags/graph` retourne les nœuds avec `trackCount`, les liens `parentEdges` et les liens `cooccurrenceEdges` filtrés par `minCooccurrence` et `includeHidden`, et refuse `401` sans session et `422` sur paramètres invalides.
- La conformité vérifie `getTagGraph` contre le schéma OpenAPI gelé.
- Les tests unitaires couvrent la simulation/projection du graphe (global + focus local + filtres) et le basculement Liste / Graphe sur `/tags`.
- Les vérifications `pnpm check` et `pnpm conformance` passent sans erreur.

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```

## Hors périmètre

Voir la [spec S38](../spec/features/S38-graphe-des-tags.md).
