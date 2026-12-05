# S15-003. Rendre la file d'un salon modifiable par deux comptes

Statut : implémenté sur Effect, intégré sur `main` le 5 décembre 2026 sans revue humaine préalable, à la demande de l'utilisateur ; la revue humaine reste due ([#3](https://github.com/OzakIOne/sonar/issues/3)). Les critères passent, la conformité Effect est verte, et la migration `8_social_rooms` attend la revue humaine. Ce ticket ne fournit ni parité Go ni activation sur une instance réelle.

- Code : [`social/rooms.ts`](../../apps/server-effect/src/social/rooms.ts), [`social/room-queue.ts`](../../apps/server-effect/src/social/room-queue.ts), [`repositories/social-rooms.ts`](../../apps/server-effect/src/repositories/social-rooms.ts), [`http/social-routes.ts`](../../apps/server-effect/src/http/social-routes.ts).
- Preuves : [`social-rooms.test.ts`](../../apps/server-effect/src/http/social-rooms.test.ts) couvre chaque ligne Salon des [scénarios P5](../spec/contract/p5-conformance.md) avec trois comptes réels. [`social-expiry.test.ts`](../../apps/server-effect/src/social/social-expiry.test.ts) couvre l'expiration avec `TestClock`. Les scénarios HTTP de [`packages/conformance/src/social.ts`](../../packages/conformance/src/social.ts) couvrent le reste, sauf l'expiration : une conformité HTTP ne peut pas attendre une heure.
- Transaction : la lecture des droits, la clé, la version et la limite de taille, l'écriture de la file et l'enregistrement de la clé passent dans une seule transaction SQLite `BEGIN IMMEDIATE`. Un `UPDATE … WHERE queue_version = ?` garde aussi la version.
- Ordre de fusion : le migrateur Effect ignore toute migration dont l'identifiant est inférieur ou égal au dernier appliqué. `8_social_rooms` doit donc arriver sur `main` après la migration 7 des comptes famille. Une base qui aurait exécuté 8 avant l'existence de 7 n'appliquerait jamais 7.

## Objectif

Implémenter sur Effect les opérations de salon et d'invitation après gel de [S15-001](S15-001-social-contract.md). Les tests utilisent deux comptes distincts et un tiers sur une base isolée. L'activation sur une instance dépend de la [vérification des droits des membres](S15-002-social-member-preflight.md).

## Critères d'acceptation

- Un salon et son invitation sont privés. Seul le destinataire authentifié accepte l'invitation. L'hôte ferme le salon, ou révoque l'invitation et l'accès de l'invité. Après révocation ou départ, le serveur refuse la lecture et les écritures de l'ancien invité.
- Chaque entrée possède un identifiant indépendant de celui de la piste. La transaction vérifie les droits, la version et la clé d'opération avant d'écrire. Deux modifications concurrentes ne gagnent pas la même version. Une répétition autorisée ne duplique pas une entrée.
- La liste est bornée et validée sans modifier la file personnelle, les playlists ou les sessions P4. Les transitions refusées laissent version et file inchangées.
- La migration est additive, testée sur copie et soumise à revue humaine. La suite HTTP prouve les cas salon des [scénarios P5](../spec/contract/p5-conformance.md) ainsi que l'égalité du contrat servi.

## Hors périmètre

Pas d'interface de salon, de lecture audio distante, de SSE, d'enrôlement public ou de fusion de goûts. Aucune activation sur la base de l'utilisateur.

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```
