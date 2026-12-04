# S10-001. Cadrer le contrat des sessions sociales

Statut : [proposition OpenAPI](../spec/contract/p5-openapi.draft.yaml) à relire. Elle est distincte du contrat servi. Aucune route P5 n'est implémentée.

## Objectif

Préparer les opérations de la [spec P5](../spec/features/P5-social.md) et les [scénarios de conformité](../spec/contract/p5-conformance.md). L'[ADR-0016](../adr/0016-host-only-social-room.md) fixe le lieu de lecture. Geler OpenAPI après revue humaine, avant toute route ou migration.

## Critères d'acceptation

- Séparer l'invitation et l'adhésion d'une session authentifiée. Modéliser l'hôte, le membre et le compte tiers sans modifier le périmètre d'autorisation de P4.
- Définir les transitions de file, la version attendue, les réponses à un conflit et à un rejeu, la récupération après reconnexion et l'effet d'une révocation.
- Décrire les données qui entrent dans le calcul des goûts, les sorties visibles, le consentement, le minimum de signal et la révocation. Aucun historique brut ni favori brut n'est partagé.
- Démontrer comment provisionner deux comptes de test sans route publique dédiée aux tests. Pour l'usage réel, ne pas introduire l'inscription libre sans revue des permissions `member` existantes.
- Préparer la conformité pour deux comptes et un tiers avec une base isolée. Ne pas annoncer une validation HTTP tant que les routes ne sont pas implémentées.

## Hors périmètre

Pas de modification des opérations P4, de route applicative, de déploiement ni de migration dans ce ticket. Le son reste sur l'appareil hôte. Les tickets [salon](S10-003-shared-queue-server.md) et [fusion](S10-004-taste-blend-server.md) prennent la suite après le gel, puis le [parcours web](S10-005-social-web.md).

## Vérification

```sh
npm_config_manage_package_manager_versions=false pnpm dlx --package=typescript@5.9.3 --package=openapi-typescript@7.13.0 openapi-typescript docs/spec/contract/p5-openapi.draft.yaml -o packages/conformance/src/p5-openapi/generated.ts
pnpm exec vitest run packages/conformance/src/social-contract.test.ts
pnpm check:contract
pnpm check
```
