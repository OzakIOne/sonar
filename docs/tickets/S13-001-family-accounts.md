# Ticket S13-001 — Comptes famille

## Objectif

Le propriétaire crée, renomme, réinitialise et supprime des comptes `member` depuis l'API et la page Réglages, sans migration et sans perte de ses données.

## Hors périmètre

- Inscription publique, invitations, changement de rôle, jetons d'API par compte.
- Backend Go.

## Dépendances

- [Spec A2](../spec/features/A2-family-accounts.md), [ADR-0017](../adr/0017-family-accounts.md)
- [S10-006](S10-006-admin-read-boundary.md) : frontière d'administration, livrée dans la même tranche
- Contrat 1.2.0 : `POST /users`, `PATCH /users/{userId}`, `DELETE /users/{userId}`

## Critères d'acceptation

1. Contrat 1.2.0 gelé, client `@sonar/api-client` régénéré, `GET /openapi.json` identique au fichier.
2. Création : `201` membre ; doublon sans tenir compte de la casse `409 username_taken` ; bornes du setup `422` ; membre `403`, anonyme `401`, sans CSRF `403 csrf_missing`.
3. Réinitialisation du mot de passe : l'ancien mot de passe et les sessions du membre ne fonctionnent plus, le nouveau oui, et les sessions du propriétaire restent valides.
4. Suppression : `204`, la session du membre répond `401`, aucune ligne orpheline (`PRAGMA foreign_key_check` vide), aucune ligne du membre dans les tables liées à `users`, nombre de lignes du propriétaire inchangé. Le test échoue si une table liée à `users` n'est pas couverte.
5. Le propriétaire n'est ni modifiable ni supprimable par ces routes (`409 owner_protected`).
6. Web : section Famille visible du seul propriétaire, formulaire de création validé, renommage, réinitialisation et suppression confirmée ; libellés en français et en anglais.
7. E2E `family.spec.ts` : le propriétaire crée un membre ; le membre, dans un autre contexte navigateur, voit la bibliothèque mais pas la playlist du propriétaire ni la section Famille ; après suppression, la session du membre est rejetée.
8. Conformance : création, doublon, `403` du membre sur les lectures d'administration, suppression qui révoque la session.

## Commande de vérification

```bash
VITEST_MAX_WORKERS=4 pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
pnpm exec playwright test apps/web/e2e/family.spec.ts apps/web/e2e/a11y.spec.ts
```
