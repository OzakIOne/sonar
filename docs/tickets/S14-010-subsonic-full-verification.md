# Ticket S14-010 — Vérification complète, clients réels, conformité et revue sécurité

Statut : à faire.

## Objectif

Étendre la suite de conformité et le smoke test clients réels (`py-opensonic`, `go-subsonic`) aux nouvelles méthodes, mettre à jour le runbook et `docs/verification.md`, et mener une revue de sécurité indépendante.

## Hors périmètre

- Smoke test manuel avec Symfonium / Feishin.

## Dépendances

- S14-006, S14-007, S14-008, S14-009.

## Critères d'acceptation

1. `packages/conformance` vérifie les nouvelles capacités Subsonic (`tokenInfo`, `setRating`, `star`/`getStarred2` album, `savePlayQueue`/`getPlayQueue`, `createBookmark`/`getBookmarks`, `getScanStatus`, `getInternetRadioStations`, refus propriétaire pour un membre).
2. `scripts/subsonic-client-smoke.sh` (py-opensonic 11.0.0 et go-subsonic) exerce les nouvelles méthodes contre un backend jetable neuf et passe intégralement.
3. `VITEST_MAX_WORKERS=4 pnpm check`, conformité, smoke clients réels et Playwright (`subsonic.spec.ts`, `family.spec.ts`) sont verts.
4. Revue de sécurité indépendante en lecture seule exécutée ; chaque remarque acceptée est corrigée avec un test de régression.
5. `docs/runbook.md` et `docs/verification.md` consignent les résultats observés.

## Commande de vérification

```bash
VITEST_MAX_WORKERS=4 pnpm check
```
