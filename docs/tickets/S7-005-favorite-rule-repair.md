# S7-005. Bloquer les corrections invalides ou périmées des règles

Statut : fait. Voir le [relevé de vérification des favoris](../favorites-upgrade-check.md).

## Objectif

Traiter les écarts de validation et de concurrence relevés lors de la revue du [lot favoris](../spec/features/P0-track-favorites.md). Le [domaine](../spec/01-domain.md) et le [contrat HTTP actuel](../spec/contract/openapi.yaml) font foi. Aucune migration ni nouvelle opération.

## Critères d'acceptation

- Un opérateur booléen sans opérande ou une directive `limit` non entière renvoie `422 invalid_query` avec une position numérique. Les alias `sort:added-`, `sort:artist+` et `sort:playcount-` fonctionnent sans retirer les tris déjà acceptés.
- Les mutations de vues et de playlists rejettent une expression invalide sans enregistrer le nom ni la règle. Une expression historique reste visible et corrigeable.
- Sur PATCH d'une playlist, `If-Unmodified-Since` est évalué dans la transaction avant toute écriture. Un en-tête périmé renvoie `409 stale_write`. Le client sans précondition garde son comportement.
- La suite partagée exerce les refus et lit l'état après le PATCH refusé contre le vrai backend.

## Hors périmètre

Pas de réécriture automatique des règles, de nouveau mécanisme de tri (`sort:bpm-` ou `sort:random`), de modification du tri de l'API catalogue ni d'activation de la migration.

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```
