# Ticket S13-001 — Comptes famille

Statut : fait. ADR-0017 validé le 6 décembre 2026 ([#3](https://github.com/OzakIOne/sonar/issues/3)) ; prouvé par `packages/web-e2e/test/family.test.ts` et la conformité.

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
3. Réinitialisation du mot de passe : l'ancien mot de passe, les sessions et le mot de passe Subsonic du membre ne fonctionnent plus, le nouveau mot de passe oui, et les sessions du propriétaire restent valides.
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

## Historique : le commit `wip` (`ukmvwvrz`)

Le dernier commit A2 publié sur `main` porte le message `wip`. L'historique publié ne se réécrit pas ; voici son contenu réel, qui est complet et couvert par les tests de `family.test.ts` :

- `guards.ts` : ajoute `requireOwnerSession` (session cookie du propriétaire puis CSRF) et remplace les trois copies locales `requireMutation`/`requireOwnerMutation` des routes d'acquisition, d'import et des comptes. Le jeton d'API du serveur reste refusé sur ces routes.
- `members.ts` et `users.ts` : la création d'un membre passe par un seul `INSERT … ON CONFLICT (username) DO NOTHING` au lieu d'une lecture puis d'une écriture, et refuse un identifiant entouré d'espaces (`422`).
- `sessions.ts` et `playback-handoff.ts` : la suppression des lecteurs de transfert d'écoute quitte `revokeUserSessions` (renommé `deleteUserSessions`) pour `deleteUserPlaybackPlayers`, appelés tous deux dans la transaction de réinitialisation.
- La fermeture des flux d'événements de lecture passe par `Effect.sync` au lieu d'un appel direct dans le générateur.

La revue indépendante de la tranche a ensuite remplacé `SELECT changes()` par `RETURNING`, déplacé la règle des espaces dans la validation commune au setup et ajouté la révocation Subsonic à la réinitialisation (voir l'[ADR-0017](../adr/0017-family-accounts.md)).

## Revue indépendante (5 décembre 2026)

Un agent qui n'a pas écrit le code a relu toute la tranche sur `main`. Remarques et suites :

| Remarque | Suite |
| --- | --- |
| La réinitialisation laissait le mot de passe Subsonic du membre actif | Corrigée : suppression dans la même transaction, test Vitest et contrôle de conformité |
| `SELECT changes()` après l'insertion pouvait lire le résultat d'une autre fibre | Corrigée : `RETURNING id`, test de créations simultanées |
| Espaces autour de l'identifiant refusés pour un membre mais pas au setup | Corrigée : règle commune dans `validateCredentials`, documentée au contrat |
| La connexion répondait plus vite pour un identifiant inconnu | Corrigée : dérivation d'un mot de passe factice |
| `PATCH /auth/me` acceptait un nouveau mot de passe vide ou de plus de 256 caractères | Corrigée : bornes du contrat appliquées et testées |
| Mutations d'administration, jeton serveur et CSRF des routes de comptes non testés pour un membre | Couverts par `admin-boundary.test.ts` et `family.test.ts` ; `/cache` ajouté aux lectures refusées de la conformité |
| Suppression jamais testée avec un salon ou une fusion partagés | Couverte par un test dédié |
| Échecs du panneau Famille tous affichés pareil ; identifiant e2e fixe | Corrigés : messages « compte disparu » et « session expirée », identifiant unique, absence de requête `/users` côté membre vérifiée |
| Copies locales des gardes et lecture du repository dans le handler de liste | Corrigées : gardes de `guards.ts`, `listAccounts` dans le service des membres, exports morts retirés |
| Documentation de la suppression incomplète (salons, fusions, Subsonic) | Corrigée : ADR, spec, contrat, runbook, glossaire, libellés |
| Pas de limite de débit sur `/users` | Refusée : routes réservées à la session du propriétaire avec CSRF ; décision dans l'ADR-0017 |
| Pas de limite par adresse IP sur la connexion (essai d'un mot de passe sur plusieurs identifiants) | Corrigée après la tranche : seau de 30 échecs par adresse en plus du seau par compte, web et Subsonic ; décision dans l'ADR-0009 |
| `PATCH /auth/me` ne révoque pas les autres sessions ni le mot de passe Subsonic | Corrigée après la tranche : la session courante reste, les autres sessions, lecteurs et le mot de passe Subsonic sont révoqués dans une transaction ; décision dans l'ADR-0017 |
| L'invitation sociale cherche l'identifiant exact, sensible à la casse | Corrigée après la tranche : recherche sans casse, comme la connexion ; descriptions du contrat 1.2.0, spec P5 et conformité mises à jour |
| `database.ts` envoie quatre `PRAGMA` en une instruction et seul `foreign_keys` s'applique (`synchronous` reste `FULL`) | Corrigée après la tranche : un `PRAGMA` par instruction, `synchronous = NORMAL` retenu en WAL, décision dans [ADR-0009](../adr/0009-auth.md) |
| Identifiant de compte non UUID : `404` plutôt qu'une erreur de validation | Refusée : même comportement que les autres routes à identifiant |
| Liste limitée aux 200 premiers comptes | Refusée : un serveur familial n'approche pas cette borne |
