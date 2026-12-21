# Ticket S14-004 — Panneau « Clients Subsonic » dans Réglages

Statut : fait. Prouvé par [`settings-subsonic.test.ts`](../../apps/web/src/effect-pages/settings-subsonic.test.ts) et `packages/web-e2e/test/subsonic.test.ts`.

## Objectif

Afficher l'adresse du serveur, le nom d'utilisateur et l'état du mot de passe Subsonic ; générer, régénérer et révoquer ; afficher le mot de passe une seule fois avec un bouton Copier.

## Hors périmètre

- Liste d'appareils, plusieurs mots de passe.

## Dépendances

- S14-001, S14-002

## Critères d'acceptation

1. Panneau dans la section Compte, filtré par la recherche des réglages.
2. Chaînes fr et en via i18n.
3. Test Effect UI : génération affichée une fois, révocation, erreurs en toast.
4. Audit axe de `/settings` sans violation.

## Commande de vérification

```bash
pnpm exec vitest run apps/web/src/effect-pages/settings-subsonic.test.ts && SONAR_E2E_BACKEND_PORT=18280 SONAR_E2E_WEB_PORT=13200 pnpm exec playwright test apps/web/e2e/a11y.spec.ts
```
