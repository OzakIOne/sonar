# Ticket S11-004 — Garder un album ou une playlist hors-ligne

Statut : fait. Prouvé par [`collection-actions.test.ts`](../../apps/web/src/effect-pages/collection-actions.test.ts) et l'e2e `pwa-offline.spec.ts`.

## Objectif

Action **Garder hors-ligne** / **Retirer du hors-ligne** sur l'album et la playlist, téléchargements en série.

## Hors périmètre

- Synchronisation automatique des playlists qui changent.

## Dépendances

- [Spec P7 §4](../spec/features/P7-quick-wins.md#4-garder-une-collection-hors-ligne-s11-004)
- `lib/offline.ts`

## Critères d'acceptation

1. Une commande partagée télécharge en série les morceaux absents du cache, compte les échecs et s'arrête sur `OfflineLockedError`.
2. Le libellé bascule selon que tous les morceaux sont gardés (abonnement à `offline.entries()`).
3. Toast de bilan FR/EN.
4. Pendant la série, l'action est désactivée et indique **Téléchargement…**.
5. E2E : garder un album hors-ligne rend tous ses morceaux visibles dans la page Hors-ligne.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/web/src/effect-pages/collection-actions.test.ts && pnpm exec playwright test apps/web/e2e/quick-wins.spec.ts -g offline
```
