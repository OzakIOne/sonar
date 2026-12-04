# S10-004. Calculer une fusion de goûts privée

## Objectif

Implémenter sur Effect le consentement entre deux comptes et le résultat décrit par la [spec P5](../spec/features/P5-social.md). Dépend du gel de [S10-001](S10-001-social-contract.md), de l'isolation des droits `member` et de la table de favoris. Ne dépend pas de l'interface ni de l'ouverture d'un salon.

## Critères d'acceptation

- Le destinataire réel doit accepter l'invitation. Une invitation pending, expirée ou révoquée ne produit aucun score ni aucune liste. Chaque partie peut retirer son consentement. Un tiers n'a accès à aucun résultat.
- Lire les favoris disponibles et calculer un résultat déterministe pendant une lecture cohérente des consentements. Moins de cinq favoris d'un côté renvoie l'état de signal insuffisant. Sinon, prouver 0 %, 100 % et une intersection partielle avec des fixtures distinctes.
- Aucun favori brut, historique, compteur par compte ou attribution dans la réponse. La lecture ne crée ni playlist ni export. Vérifier la révocation, la confidentialité HTTP et l'égalité du contrat servi avec les [scénarios P5](../spec/contract/p5-conformance.md).

## Hors périmètre

Pas de recommandation implicite issue des écoutes, de calcul en arrière-plan, de conservation d'un résultat après révocation ou de partage public. Migration additive soumise à revue humaine, sans activation live.

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```
