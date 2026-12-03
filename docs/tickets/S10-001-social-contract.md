# S10-001. Cadrer le contrat des sessions sociales

## Objectif

Préparer les opérations et les scénarios de conformité de la [spec P5](../spec/features/P5-social.md). Dépend du choix sur le lieu de lecture audio, de la règle de consentement pour les goûts et d'un scénario de test avec deux comptes. Geler OpenAPI après revue humaine, avant toute route ou migration.

## Critères d'acceptation

- Séparer l'invitation et l'adhésion d'une session authentifiée. Modéliser l'hôte, le membre et le compte tiers sans modifier le périmètre d'autorisation de P4.
- Définir les transitions de file, la version attendue, les réponses à un conflit et à un rejeu, la récupération après reconnexion et l'effet d'une révocation.
- Décrire les données qui entrent dans le calcul des goûts, les sorties visibles, le consentement, le minimum de signal et la révocation. Aucun historique brut ni favori brut n'est partagé.
- Démontrer comment provisionner deux comptes de test sans route publique dédiée aux tests. Pour l'usage réel, ne pas introduire l'inscription libre sans revue des permissions `member` existantes.
- Préparer la conformité pour deux comptes et un tiers avec une base isolée. Ne pas annoncer une validation HTTP tant que les routes ne sont pas implémentées.

## Hors périmètre

Pas de mise à jour des contrats existants de P4, de déploiement, ni de migration dans ce ticket. La synchronisation audio des invités dépend de la décision produit.

## Vérification

```sh
pnpm check:contract
pnpm --filter @sonar/api-client generate
pnpm --filter @sonar/api-client typecheck
```
