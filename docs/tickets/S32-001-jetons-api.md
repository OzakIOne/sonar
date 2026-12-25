# S32-001. Ouvrir l'API par des jetons personnels

Statut : fait ; la revue des permissions a été faite par l'agent, à la demande du propriétaire du projet. Décision : [ADR-0040](../adr/0040-jetons-api-personnels.md). Règles : [S32](../spec/features/S32-jetons-api.md).

## Objectif

Permettre à un script ou à une autre application d'utiliser Sonar au nom d'un compte, sans son mot de passe, selon S32.

## Lots

- **A. Serveur** : table, gardes de lecture et d'écriture, routes de gestion.
- **B. Contrat et client** : `personalToken` par opération, option `token` du client typé.
- **C. Interface** : panneau « Jetons d'API », en français et en anglais.
- **D. Documentation** : page `/api/docs` et guide `docs/api.md`.
- **E. Accès complet** : portée `full` et `SONAR_API_TOKEN` sur toute l'API.

## Critères d'acceptation

- Le contrat et le serveur s'accordent sur chaque opération.
- La valeur d'un jeton n'est ni en base, ni dans une liste.
- Aucun jeton ne dépasse les droits de son compte.
- Révoquer, laisser expirer ou changer le mot de passe coupe l'accès à la requête suivante.
- La migration s'annule sans toucher aux autres données.

## Vérification

```sh
pnpm check
pnpm conformance
pnpm e2e
```
