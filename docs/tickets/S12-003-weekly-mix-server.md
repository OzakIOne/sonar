# S12-003. Calculer le mix hebdomadaire sur Effect

Statut : fait. Prouvé par [`weekly-mix.test.ts`](../../apps/server-effect/src/http/weekly-mix.test.ts).

Dépend de [S12-002](S12-002-weekly-mix.md) et du [contrat approuvé](../spec/contract/openapi.yaml).

Preuves : le [test HTTP Effect](../../apps/server-effect/src/http/weekly-mix.test.ts) vérifie le classement, les changements de semaine, les plafonds et l'isolation. La conformité partagée vérifie le contrat servi, l'authentification, les en-têtes et le résultat à historique vide.

## Objectif

Retourner le mix privé du compte connecté selon les [règles P6](../spec/features/P6-weekly-mix.md), sans écrire ni exposer l'historique.

## Critères d'acceptation

- La route donne un mix `ready`, `empty` avec le motif prévu, ou une erreur HTTP, sans autre état. La réponse JSON est privée et non stockable.
- La sélection associe les écoutes du compte et les tags effectifs dans la bibliothèque. Vérifier les bornes, le classement, le plafond, les pistes manquantes et l'isolation sur des fixtures multi-compte.
- La conformité HTTP vérifie l'authentification, le cas sans signal, les en-têtes et l'égalité du contrat servi. Suivre la [matrice P6](../spec/contract/p6-weekly-mix-conformance.md).

## Hors périmètre

Pas de migration, tâche planifiée, changement des données de production, interface web ou revendication de parité Go.

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```
