# S12-005. Retrouver les recherches récentes en bibliothèque

Statut : fait. Prouvé par [`recent-searches.test.ts`](../../apps/web/src/lib/recent-searches.test.ts).

Appliquer la [spec des recherches récentes](../spec/features/library-recent-searches.md) sur la recherche de bibliothèque existante. Pas de nouvelle route HTTP, de migration ni de changement du DSL.

## Critères d'acceptation

- Une action de recherche explicite enregistre un terme non vide. Le filtrage en direct, les raccourcis et les liens préfiltrés restent inchangés.
- Les huit dernières recherches distinctes survivent à un rechargement. Réappliquer un terme le remonte et conserve les autres filtres. Effacer l'historique ne change pas la recherche en cours.
- Une autre session de compte ne voit pas ces entrées ; un accès au stockage refusé ne bloque pas la recherche. Tous les libellés passent par i18n.
- L'interface conserve les contrôles natifs du formulaire et fonctionne au clavier. Un test Chromium vérifie la persistance, la réapplication et l'effacement.

## Vérification

Le [scénario E2E Effect UI](../../packages/web-e2e/test/recent-searches.test.ts) (plus la composition IME dans [`browser-smoke.spec.ts`](../../apps/web/e2e/browser-smoke.spec.ts)) couvre l'enregistrement explicite, le rechargement, la réapplication, l'effacement, les comptes séparés, le stockage refusé, la composition de texte et le chargement tardif de la session. `pnpm check` : 545 tests ; Chromium : 70 tests ; PWA : 4 tests. Pas de modification du contrat HTTP.

```sh
pnpm check
pnpm exec playwright test apps/web/e2e/recent-searches.spec.ts
```
