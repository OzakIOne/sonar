# ADR-0033 — Appareils connectés du compte et transfert direct

Statut : accepté le 24 décembre 2026. Porte à double sens : la présence vit en mémoire, aucune migration n'est ajoutée. Complète l'[ADR-0015](0015-confirm-device-handoff.md), dont la règle d'arrêt confirmé reste entière.

## Contexte

Le transfert de l'ADR-0015 passe déjà par le serveur et par le compte, jamais par le réseau local. Il demande pourtant deux gestes, un sur chaque appareil, en moins d'une minute, et aucun appareil ne sait quels autres sont connectés. Depuis un téléphone en 5G, on ne peut pas reprendre ce que joue l'ordinateur resté à la maison sans aller y toucher un bouton.

## Décision

1. Un lecteur est **connecté** tant qu'il tient ouvert son flux `GET /api/v1/playback/events`. L'adresse IP et le réseau n'entrent jamais en compte.
2. `GET /api/v1/playback/players` liste les autres lecteurs connectés du compte. `PUT /api/v1/playback/presence` y joint le titre en cours, que le serveur résout lui-même. Un événement `players.updated`, sans contenu, invite les autres lecteurs à relire la liste.
3. `POST /api/v1/playback/transfers` ouvre un transfert entre deux lecteurs connectés. L'appelant est l'un des deux.
   - Appelé par la destination, il crée une demande `pending` : la source s'arrête et confirme.
   - Appelé par la source, il crée une offre réservée à la destination. Celle-ci la réclame d'elle-même, ce qui prouve qu'elle est joignable avant que la source s'arrête.
4. Les deux expirent après 15 secondes et ne sont visibles que de leurs deux participants.

## Conséquences

- Tout appareil connecté au compte peut arrêter la lecture d'un autre ou lui en envoyer une, sans geste sur place. La session du compte est la seule autorisation.
- Le titre en cours est visible des autres appareils du même compte. Il n'est ni persisté ni journalisé.
- Un redémarrage du serveur vide la liste ; elle se reconstitue à la reconnexion des flux. La présence suppose un seul processus serveur, comme le reste du flux P4.
- Un appareil qui perd brutalement le réseau peut rester listé jusqu'à la fermeture de sa connexion. Un transfert vers lui expire sans arrêter la source.
- Un navigateur peut refuser la lecture automatique sur une destination où personne n'a encore touché la page : la piste y est prête, en pause.

## Alternatives écartées

- **Découverte sur le réseau local (mDNS)** : inaccessible à un navigateur, et sans effet en 5G.
- **WebRTC entre appareils** : ajoute un relais et une signalisation alors que l'audio vient déjà du serveur.
- **Présence en base** : chaque changement de piste écrirait une ligne, à purger, pour une donnée sans valeur après la déconnexion.
- **Arrêter la source dès l'envoi** : couperait la musique pour une destination éteinte.
