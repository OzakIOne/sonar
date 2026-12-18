# Ticket S24-001 — Chemins configurables et dossiers de bibliothèque

Statut : fait. `pnpm check` : lint, typage, format et contrat verts ; tests verts fichier par fichier, la suite complète expire par intermittence sous une charge machine de 30 sans échec reproductible. `pnpm conformance` 59/59. Revue humaine due pour `GET`/`PUT /api/v1/library/paths` (lecture de dossiers arbitraires par le propriétaire).

## Objectif

Rendre l'inbox et l'arbre géré configurables depuis le client et indexer plusieurs dossiers sur place, selon [S24](../spec/features/S24-library-folders.md) et l'[ADR-0031](../adr/0031-dossiers-de-bibliotheque.md).

## Critères d'acceptation

1. Migration `16_server_settings` et son retour arrière ; `packages/contract/db/schema.sql` à jour.
2. `SONAR_LIBRARY_FOLDERS` lue au démarrage ; chaque variable de chemin définie verrouille son champ.
3. `GET` et `PUT /api/v1/library/paths`, réservés au propriétaire, avec les erreurs de la spec ; contrat OpenAPI, liste gelée de `scripts/check-contract.rb` et `@sonar/api-client` à jour.
4. Le scan, le scan vidéo et l'acquisition utilisent les chemins effectifs ; les fichiers des dossiers gardent leur chemin ; un dossier illisible marque ses pistes absentes sans échouer.
5. `isInside` correct avec les séparateurs Windows.
6. `PluginContext.inboxDir` ; `streamrip` et `yt-dlp` l'utilisent par défaut.
7. Section **Bibliothèque** dans les réglages web, textes traduits.

## Vérification

```sh
pnpm exec vitest --run apps/server-effect/src/library/library-paths.test.ts
pnpm check
pnpm conformance
```
