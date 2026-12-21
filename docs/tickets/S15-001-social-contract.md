# S15-001. Cadrer le contrat des sessions sociales

Statut : gelé dans [`openapi.yaml`](../spec/contract/openapi.yaml) en version 1.2.0 et intégré sur `main` le 5 décembre 2026 ; revue humaine du contrat et de la migration `8_social_rooms` validée le 6 décembre 2026 ([#3](https://github.com/OzakIOne/sonar/issues/3)). La proposition `p5-openapi.draft.yaml` est supprimée : le contrat servi la remplace.

## Écarts par rapport à la proposition

Défauts trouvés pendant l'implémentation et corrigés dans le contrat gelé :

- L'hôte n'avait aucun moyen explicite de se réserver la prochaine entrée : la proposition réutilisait `remove`, ouvert aux deux membres et à n'importe quelle entrée. Le contrat ajoute l'édition `claim`, réservée à l'hôte et à la première entrée. Un invité reçoit `403 forbidden` ; une autre entrée renvoie `422 room_queue_entry_invalid`.
- Un corps de mutation hors schéma n'avait pas de statut : la réponse `422` n'accepte que deux codes. Un corps invalide ou une clé `Idempotency-Key` absente ou mal formée renvoie `400 invalid_request`.
- Un identifiant social mal formé renvoie `404 not_found`, comme une ressource inconnue, au lieu de `400`. La réponse ne distingue donc pas un identifiant inventé d'un identifiant expiré.
- Un invité qui tente de fermer le salon reçoit `404`, conformément à la réponse `SocialNotFound` (opération non accessible), et non `403`.
- La section `requestBodies` n'existe pas dans le contrat servi : le corps `SocialRecipient` est déclaré directement dans les deux opérations.
- La description de `getRoom` recommande une interrogation toutes les 3 secondes environ.
- Après l'intégration, la recherche du destinataire (`createRoom`, `inviteTasteBlend`) ignore la casse, comme la connexion : `users.username` est unique en `COLLATE NOCASE`, donc « Lea » ne peut désigner que « lea ». Le contrat 1.2.0 garde son numéro ; seules les descriptions changent. Un nom inconnu ou celui de l'émetteur, quelle que soit sa casse, reçoit toujours la même réponse `201` sans destinataire.

## Provisionnement des comptes de test

Aucune route publique n'est ajoutée. Vitest crée les membres directement dans sa base isolée. La conformité crée ses membres par la route `POST /api/v1/users` du ticket comptes famille (A2) ; la fixture `SONAR_CONFORMANCE_SEED_MEMBERS` et son CLI `seed-members.ts` ont été retirés à l'intégration.

## Objectif

Préparer les opérations de la [spec P5](../spec/features/P5-social.md) et les [scénarios de conformité](../spec/contract/p5-conformance.md). L'[ADR-0016](../adr/0016-host-only-social-room.md) fixe le lieu de lecture. Geler OpenAPI après revue humaine, avant toute route ou migration.

## Critères d'acceptation

- Séparer l'invitation et l'adhésion d'une session authentifiée. Modéliser l'hôte, le membre et le compte tiers sans modifier le périmètre d'autorisation de P4.
- Définir les transitions de file, la version attendue, les réponses à un conflit et à un rejeu, la récupération après reconnexion et l'effet d'une révocation.
- Décrire les données qui entrent dans le calcul des goûts, les sorties visibles, le consentement, le minimum de signal et la révocation. Aucun historique brut ni favori brut n'est partagé.
- Démontrer comment provisionner deux comptes de test sans route publique dédiée aux tests. Pour l'usage réel, ne pas introduire l'inscription libre sans revue des permissions `member` existantes.
- Préparer la conformité pour deux comptes et un tiers avec une base isolée. Ne pas annoncer une validation HTTP tant que les routes ne sont pas implémentées.

## Hors périmètre

Pas de modification des opérations P4, de route applicative, de déploiement ni de migration dans ce ticket. Le son reste sur l'appareil hôte. Les tickets [salon](S15-003-shared-queue-server.md) et [fusion](S15-004-taste-blend-server.md) prennent la suite après le gel, puis le [parcours web](S15-005-social-web.md).

## Vérification

```sh
pnpm --filter @sonar/api-client generate
pnpm exec vitest run packages/conformance/src/social-contract.test.ts
pnpm check:contract
pnpm check
```
