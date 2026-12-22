# S26-001. Transférer l'écoute entre les appareils connectés du compte

Statut : fait le 24 décembre 2026 ; la revue humaine des routes de présence et de transfert reste due. Décision : [ADR-0033](../adr/0033-presence-et-transfert-direct.md). Règles : [P4](../spec/features/P4-device-handoff.md).

Preuves : [`playback-transfer.test.ts`](../../apps/server-effect/src/http/playback-transfer.test.ts) couvre la liste, l'isolation entre comptes, les deux sens du transfert, l'offre réservée et l'appareil parti ; [`device-transfer.test.ts`](../../packages/web-e2e/test/device-transfer.test.ts) passe la lecture dans les deux sens avec le vrai client ; [`handoff-snapshot.test.ts`](../../apps/web/src/lib/handoff-snapshot.test.ts) couvre les files de plus de 200 pistes.

## Objectif

Depuis n'importe quel réseau, voir les appareils connectés à son compte, reprendre ici ce que joue l'un d'eux ou lui envoyer sa lecture, en un seul geste.

## Critères d'acceptation

- `GET /api/v1/playback/players` ne liste que les autres lecteurs du compte dont le flux est ouvert.
- `PUT /api/v1/playback/presence` ne conserve rien en base ; une piste inconnue ou manquante est annoncée comme aucune piste.
- `POST /api/v1/playback/transfers` refuse un appelant tiers (`403`), un lecteur d'un autre compte (`404`), un appareil déconnecté ou déjà en transfert (`409`).
- La source ne s'arrête jamais avant que la destination ait prouvé qu'elle répond.
- Si le transfert échoue après l'arrêt de la source, celle-ci reprend sa lecture.
- Une réponse perdue en route n'empêche pas la destination de démarrer.
- Deux onglets dupliqués ne partagent pas la même identité de lecteur.
- Une file de plus de 200 pistes est transmise par une fenêtre autour de la piste en cours.
- Un flux muet depuis 60 secondes est abandonné puis rouvert, pour survivre à un passage du Wi-Fi à la 5G.

## Hors périmètre

Notification poussée vers un appareil fermé, renommage d'un appareil, présence partagée entre plusieurs processus serveur.

## Vérification

```sh
pnpm check
pnpm conformance
```
