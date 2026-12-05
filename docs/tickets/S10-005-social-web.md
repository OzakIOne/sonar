# S10-005. Coéditer la file d'un salon dans le navigateur

Statut : fait le 5 décembre 2026, client web vérifié contre le serveur Effect. Prototype retenu : [variante B, page de salon distincte](../prototypes/p5-shared-queue.md), retenue par défaut et toujours à confirmer par l'utilisateur. Les membres viennent de la page Famille (A2). Preuves : [`social.spec.ts`](../../apps/web/e2e/social.spec.ts), [`social.test.ts`](../../apps/web/src/effect-pages/social.test.ts) et [la vérification](../verification.md#e2e-navigateur-réel). Le parcours salon ne touche pas aux routes de lecture P4 ; aucun test e2e ne le vérifie séparément. Aucune parité Go.

## Objectif

Relier le salon privé et la fusion de goûts au client Effect UI. Dépend des tranches [file](S10-003-shared-queue-server.md) et [fusion](S10-004-taste-blend-server.md), de l'enrôlement de membres revu et du choix d'un des [prototypes de salon](../prototypes/p5-shared-queue.md).

## Critères d'acceptation

- Deux comptes acceptent une invitation et modifient une même file réelle. L'ordre confirmé converge après une opération concurrente et après reconnexion. La sortie du salon ne modifie pas la file personnelle.
- Seul un navigateur hôte joue la file du salon après une action explicite. Ouvrir une nouvelle vue ou recharger ne lance jamais la lecture. Le navigateur invité ne lance pas l'audio. Le parcours n'accorde pas les commandes P4 à un autre compte.
- Les membres retrouvent les salons et consentements actifs après une nouvelle connexion sans identifiants locaux. Refus et révocation retirent la vue et déclenchent un retour explicite.
- Chaque compte confirme séparément l'usage des favoris avant de voir la fusion. Le texte explique que la sélection et les variations du score peuvent révéler des préférences. Aucune chaîne n'est rendue hors i18n.
- Les tests Chromium utilisent des contextes authentifiés distincts. Ils vérifient le son chez l'hôte, l'absence de son chez l'invité et la révocation en cours de consultation.

## Hors périmètre

Pas de lecture synchronisée, de transfert de rôle, d'annuaire public, de profil de goûts ni de modification des playlists personnelles.

## Vérification

```sh
pnpm check
pnpm e2e
```
