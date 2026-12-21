# S12-004. Ajouter le mix hebdomadaire à Découverte

Statut : fait. Page `apps/web/src/effect-pages/weekly-mix.ts`, prouvée par `packages/web-e2e/test/weekly-mix.test.ts`.

Dépend de [S12-003](S12-003-weekly-mix-server.md) et du [prototype A](../prototypes/p6-weekly-mix.md#L5) validé.

Preuves : le [scénario E2E Effect UI](../../packages/web-e2e/test/weekly-mix.test.ts) vérifie la lecture ordonnée, les états d'erreur et l'invalidation de la sélection, y compris après déconnexion dans un autre onglet. Le test isole les réponses du mix ; le classement est vérifié séparément par le serveur.

## Objectif

Afficher la carte **Mon mix de la semaine** sur Découverte sans gêner la recherche distante. Ne lire la sélection que sur action explicite.

## Critères d'acceptation

- La carte charge la sélection à la demande et distingue la progression, les deux états vides et une erreur réseau récupérable.
- Les résultats appartiennent au compte courant et ne sont pas persistés côté navigateur. Un changement de compte ne réaffiche pas le mix précédent.
- L'ouverture ne touche pas à la file ni à l'audio. **Lire le mix** lance la sélection dans exactement l'ordre affiché. La recherche distante reste utilisable.
- L'écran fonctionne au clavier, les libellés passent par i18n et les tests couvrent les effets de lecture et les erreurs.

## Hors périmètre

Pas de nouvel écran global, d'acquisition, de playlist enregistrée ni de partage.

## Vérification

```sh
pnpm check
pnpm e2e
```
