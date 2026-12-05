# S15-004. Calculer une fusion de goûts privée

Statut : implémenté sur Effect, intégré sur `main` le 5 décembre 2026 sans revue humaine préalable, à la demande de l'utilisateur ; la revue humaine reste due ([#3](https://github.com/OzakIOne/sonar/issues/3)). Les critères passent, la conformité Effect est verte, et la migration `8_social_rooms` attend la revue humaine.

- Code : [`social/taste-blends.ts`](../../apps/server-effect/src/social/taste-blends.ts), [`social/taste-score.ts`](../../apps/server-effect/src/social/taste-score.ts), [`repositories/taste-blends.ts`](../../apps/server-effect/src/repositories/taste-blends.ts).
- Calcul : le score vaut l'indice de Jaccard multiplié par 100, arrondi à l'entier avec un demi arrondi vers le haut, en entiers (`floor((200c + u) / 2u)`). Le calcul n'utilise que les favoris dont la piste existe et n'est pas marquée `missing`. Les consentements et les favoris des deux comptes sont lus dans une même transaction. Aucun résultat n'est conservé.
- Preuves : [`taste-blends.test.ts`](../../apps/server-effect/src/http/taste-blends.test.ts) vérifie les vecteurs 0 %, 100 % et 38 %, le signal insuffisant, l'inversion des comptes et un favori supplémentaire indisponible. Il vérifie aussi la révocation depuis une nouvelle session et le refus du tiers. [`taste-score.test.ts`](../../apps/server-effect/src/social/taste-score.test.ts) vérifie l'arrondi exact à mi-chemin (2,5 % donne 3 %) et le dédoublonnage. La conformité HTTP rejoue les vecteurs dans les deux sens.

## Objectif

Implémenter sur Effect le consentement entre deux comptes et le résultat décrit par la [spec P5](../spec/features/P5-social.md). Dépend du gel de [S15-001](S15-001-social-contract.md), de l'isolation des droits `member` et de la table de favoris. Ne dépend pas de l'interface ni de l'ouverture d'un salon.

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
