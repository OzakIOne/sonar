# S7-004. Réordonner les morceaux d'une playlist manuelle

Statut : fait. Prouvé par `packages/web-e2e/test/playlist-order.test.ts`.

## Objectif

Ajouter le parcours de la [spec de réorganisation](../spec/features/P2-playlist-order.md) à la page playlist. Le ticket dépend du PATCH de position déjà défini par OpenAPI et du client typé. Réutiliser le modèle des boutons fléchés de la file d'attente, utilisables au clavier. N'ajouter aucun raccourci global. Ne pas modifier le contrat ou les positions des playlists non manuelles.

## Critères d'acceptation

- Déplacer un morceau au milieu de la liste conserve l'ensemble des pistes et les métadonnées des lignes. En bord de liste, monter ou descendre ne change rien au-delà du dernier emplacement possible.
- Après confirmation, un rechargement et une lecture suivent le nouvel ordre. L'interface annonce la position et conserve le focus.
- Un échec du PATCH conserve l'ordre confirmé. Si le serveur a pu écrire malgré l'erreur, vérifier l'ordre par une lecture avant d'autoriser un autre déplacement. Les playlists automatiques et hybrides n'affichent pas les contrôles.
- La conformité couvre le PATCH suivi de la lecture dans l'ordre souhaité sur le backend réel.

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
pnpm e2e apps/web/e2e/playlist-order.spec.ts
```
