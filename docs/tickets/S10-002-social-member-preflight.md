# S10-002. Garantir l'isolation des comptes utilisés par P5

## Objectif

Vérifier que deux comptes distincts peuvent exercer P5 sans qu'un membre accède aux actions d'administration. Dépend du gel du [contrat des sessions sociales](S10-001-social-contract.md) pour les tests de salon. Les tests de permissions existantes peuvent précéder ce gel.

## Préparation

Le [setup actuel](../../apps/server-effect/src/auth/service.ts) initialise un seul propriétaire. La [liste des comptes](../../apps/server-effect/src/http/auth-routes.ts) est réservée au propriétaire. À défaut de provisionnement de membres, les tests utilisent des comptes ensemencés exclusivement dans leur base locale isolée, avec des mots de passe factices et une connexion normale. Deux sessions du même compte ne prouvent pas l'isolation entre comptes.

Le [stockage d'extension](../../apps/server-effect/src/plugins/loader.ts) est propre à l'extension, pas au compte. La tranche extensions réserve donc leurs actions aux propriétaires et vérifie le refus pour un membre connecté. Le catalogue des extensions reste lisible par les membres.

L'inventaire du cache est réservé au propriétaire par le contrat existant. Un [test HTTP](../../apps/server-effect/src/http/acquisition.test.ts#L262-L306) vérifie que le propriétaire reçoit la liste peuplée, le membre reçoit `403` et une requête sans session reçoit `401`. La lecture audio distante n'est pas modifiée.

Les autres lectures administratives à revoir sont regroupées dans [S10-006](S10-006-admin-read-boundary.md). L'[import YouTube Music](../../apps/server-effect/src/imports/ytmusic.ts) crée aussi des tags de bibliothèque à partir des playlists importées. Avant d'ouvrir l'accès aux membres, décider si ces annotations sont volontairement partagées et traiter les tags déjà créés sans supprimer de données.

## Avancement P5

Les tests P5 ensemencent les comptes membres uniquement dans leur base isolée : [`social-test-helpers.ts`](../../apps/server-effect/src/http/social-test-helpers.ts) pour Vitest, et le CLI [`seed-members.ts`](../../apps/server-effect/src/cli/seed-members.ts) pour la conformité. Ce CLI refuse une base sans propriétaire et n'ouvre aucune route HTTP. Les lectures administratives restent à [S10-006](S10-006-admin-read-boundary.md), traitées dans un autre espace. L'enrôlement réel des membres n'est pas couvert ici.

## Critères d'acceptation

- Un membre peut se connecter, lire la bibliothèque et gérer ses favoris. Il ne voit pas les vues, playlists, favoris ni écoutes privées du propriétaire.
- Les mutations de scan, de tags, d'acquisition, d'import et d'administration des extensions sont refusées à un membre. Vérifier notamment les actions dont les effets ne sont pas attachés à un seul compte, dont la remise à zéro des statistiques d'écoute si elle est exposée.
- Avec P5, le membre invité obtient uniquement les droits du salon accepté. Une invitation en attente ou un compte tiers n'a aucun accès à la file ni au résultat de goûts.
- Avant d'activer P5 sur une instance réelle, disposer d'un chemin d'enrôlement de membres revu. L'enrôlement manuel par l'exploitant est une option ; l'inscription publique ne fait pas partie de cette tranche.

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```

La suite vise exclusivement un serveur de test. Vérifier les permissions sans écrire dans une instance active.
