# Ticket S14-009 — Partages, radios internet, gestion des comptes et scan

Statut : à faire.

## Objectif

Implémenter les méthodes Subsonic de partage public, de radios internet, d'administration des comptes membres et de scan de bibliothèque, en respectant les règles de permission et de sécurité de Sonar.

## Hors périmètre

- Changement de `/api/v1` ou `openapi.yaml`.

## Dépendances

- S14-006, S14-007.

## Critères d'acceptation

1. `getShares`, `createShare`, `updateShare`, `deleteShare` s'appuient sur `share_links` avec `description`, validation d'échéance (futur, ≤ 365 j), cible existante (playlist du compte), et isolation stricte par compte (propriétaire compris). `getUser` expose `shareRole: true`.
2. `getInternetRadioStations`, `createInternetRadioStation`, `updateInternetRadioStation`, `deleteInternetRadioStation` : lecture tous comptes, écriture propriétaire uniquement (50 sinon), URL `http`/`https` sans identifiants ≤ 2 048 caractères, aucune requête réseau sortante.
3. `getUsers`, `createUser`, `updateUser`, `deleteUser`, `changePassword` : propriétaire uniquement (50 sinon), s'appuient sur `auth/members.ts` (mêmes transactions et révocations que `/api/v1/users`), refusent toute modification du compte propriétaire (50) et `adminRole=true` (0).
4. `getScanStatus` (tous comptes) et `startScan` (propriétaire, 50 sinon, lance le job de scan existant ou renvoie l'état si déjà en cours).
5. Tests HTTP Vitest XML + JSON couvrant les permissions propriétaire/membre, validations d'URL et isolation des partages.

## Commande de vérification

```bash
pnpm --filter @sonar/server-effect test -- src/http/subsonic-admin.test.ts
```
