# S7-006. Notifications système au changement de piste

Statut : fait. Prouvé par [`track-notifications.test.ts`](../../apps/web/src/lib/track-notifications.test.ts).

Voir la [spec P1](../spec/features/P1-track-notifications.md) et l'[issue #1](https://github.com/OzakIOne/sonar/issues/1).

## Objectif et dépendances

Permettre d'activer ou de refuser les notifications système à chaque changement de piste depuis **Réglages → Lecture**. Dépend uniquement du lecteur web, du stockage local et de la section Lecture des réglages. Le contrat HTTP reste inchangé.

## Critères d'acceptation

- Désactivées par défaut ; aucune demande de permission au chargement.
- Cliquer sur Activer demande la permission système. Si elle est accordée, le réglage s'active et survit au rechargement. Si elle est refusée ou ignorée, le réglage reste désactivé et l'état affiché est mis à jour.
- Désactiver coupe l'envoi immédiatement et survit au rechargement.
- À chaque changement de piste en lecture, une notification silencieuse remplace la précédente avec titre, artistes, album et pochette. Une pause/reprise ou une file restaurée au rechargement ne déclenche pas de notification.
- Si l'API `Notification` est absente ou refusée, le contrôle l'indique clairement et reste inerte sans erreur.

## Vérification

```sh
pnpm check
pnpm test apps/web/src/lib/track-notifications.test.ts apps/web/src/lib/player.test.ts
pnpm e2e apps/web/e2e/notifications.spec.ts
```
