# Ticket S10-001 — Glisser-déposer et parcours complet sans souris sur la file

Statut : fait. Prouvé par [`queue-drag.test.ts`](../../apps/web/src/effect-pages/queue-drag.test.ts) et [`queue.test.ts`](../../apps/web/src/effect-pages/queue.test.ts).

## Objectif

Ajouter le glisser-déposer sur les morceaux à venir dans `apps/web/src/effect-pages/queue.ts` et vérifier les parcours d'insertion et de réorganisation sans souris en E2E.

## Hors périmètre

- Modification du contrat HTTP.

## Dépendances

- [Spec P2-queue-reorder](../spec/features/P2-queue-reorder.md)

## Critères d'acceptation

1. `WatchQueueDrag` (`Mount.makeStream`) sur la liste **À suivre** de `apps/web/src/effect-pages/queue.ts` gère `dragstart`/`dragover`/`dragleave`/`drop`/`dragend` proprement avec nettoyage au démontage et indicateur visuel CSS.
2. Un test E2E (`apps/web/e2e/queue-flow.spec.ts`) prouve le parcours complet sans souris (insertion + `g q` + `Alt+ArrowUp`/`Alt+ArrowDown` + retrait) et le glisser-déposer (`dragTo`).

## Commande de vérification

```bash
pnpm fmt:check && pnpm lint && pnpm lint:effect && pnpm typecheck && pnpm test apps/web/src/effect-pages/queue.test.ts
```
