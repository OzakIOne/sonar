# P4. Reprendre l'écoute sur un autre appareil

Statut : livré sur `main`. Contrat gelé par `12163be0` (porté à 1.2.0 depuis), backend et panneau Appareils par `4e753a5f`, durcissement par `0ae17709`, machine de transfert par `7ab8f3c0` ; l'e2e `device-handoff.spec.ts` passe. La revue humaine du contrat reste due, comme le rappelle le ticket [S8-001](../../tickets/S8-001-handoff-contract.md). Voir l'[epic #1](https://github.com/OzakIOne/sonar/issues/1) et l'[ADR-0015](../../adr/0015-confirm-device-handoff.md).

## Point de départ

Le [lecteur web](../../../apps/web/src/lib/player.ts) possède l'élément audio et sa file locale. Son chargement normal peut lancer la lecture ; la reprise distante aura besoin d'une préparation sans lecture. La restauration de file existante sert à l'annulation d'une action locale, pas au transfert.

L'[API commune](../contract/openapi.yaml) ne déclare pas de ressource de transfert. La [suite de conformité](../../../packages/conformance/README.md) devra tester le nouveau contrat contre les backends qui l'implémentent. Le travail Go reste séparé tant que le fork n'expose pas l'API Sonar.

## Premier parcours

1. Depuis un second navigateur connecté au **même compte**, demander à reprendre la lecture en cours.
2. Reprendre la même piste avec sa file et la position capturée sur le premier navigateur. Cible : un écart maximal d'une seconde avec la position confirmée, hors temps de chargement.
3. Le premier navigateur coupe son audio et affiche quel appareil a repris la lecture. Il devient télécommande dans une tranche suivante. Le premier parcours ne transmet aucune commande à distance.

Les deux navigateurs lisent depuis le même serveur Sonar. Ils ne s'envoient ni audio, ni URL blob, ni droits d'accès. Le changement de navigateur n'altère pas les playlists ou les réglages locaux, notamment le volume, les raccourcis et le minuteur de sommeil. Un transfert ne partage rien avec un autre compte.

## Arrêt confirmé avant reprise

Le navigateur source confirme qu'il a arrêté sa lecture avant que la destination puisse démarrer. Sans confirmation, la demande expire et la destination reste silencieuse. Si une réponse réseau manque, la destination relit l'état de sa demande avant d'annoncer le résultat. Elle ne repart jamais depuis une position provisoire.

## Contraintes pour la première tranche

- Le lecteur reste propriétaire de l'audio. Le serveur arbitre les transferts pour le compte, jamais pour le navigateur à partir de son seul identifiant. Le navigateur destination relit les pistes via l'API avec sa propre session.
- Une commande en retard ne peut pas écraser un transfert plus récent. Deux destinations qui tentent de reprendre en même temps ne peuvent pas toutes deux réussir. Cette garantie concerne les lecteurs qui participent au transfert ; elle n'interdit pas la lecture locale indépendante sur deux appareils.
- Un fichier indisponible sur le serveur et une lecture automatique refusée par le navigateur donnent un retour explicite. Une piste téléchargée uniquement dans le navigateur source n'est pas transférable sans source serveur.
- La reprise distante n'est pas la restauration locale de la file. Elle ne modifie pas le comportement actuel quand aucun appareil ne demande de transfert.
- Les événements de présence, la télécommande, la reprise après crash et le transfert hors réseau ne font pas partie de cette première tranche. La solution devra pouvoir ajouter ces fonctions sans réécrire les identités ou la règle de concurrence.

## Transitions à couvrir par le contrat

Le serveur enregistre une offre, puis une demande temporaire pour une seule destination. La source coupe l'audio, annule tout chargement en cours et relève sa position. Sa confirmation valide la demande, la source et la version de contrôle dans une même transaction. Le serveur publie alors la file, la position finale et la nouvelle version au destinataire. Une réponse perdue se résout en relisant la demande ; un délai expiré ne prouve pas l'arrêt.

La destination prépare la piste à la position confirmée avant de la jouer. Si le navigateur impose un geste utilisateur, elle affiche **Lire**. Si la source s'est arrêtée mais que sa confirmation arrive après expiration, elle ne redémarre pas seule. Un échec après confirmation ne réactive pas non plus la source.

Le [ticket S8-001](../../tickets/S8-001-handoff-contract.md) définit le contrat et les cas de conformité de la première tranche serveur. Le flux de présence de P4 suit cette tranche. Le prototype peut interroger l'état à intervalle borné tant qu'une demande est en cours.

## Appareils connectés et transfert direct

Cette tranche suit l'[ADR-0033](../../adr/0033-presence-et-transfert-direct.md) et le ticket [S26-001](../../tickets/S26-001-transfert-direct.md). Le panneau **Appareils** liste les autres appareils connectés au compte, avec leur titre en cours, quel que soit leur réseau.

- **Écouter ici** reprend ce que joue l'appareil choisi : il s'arrête, confirme sa position, puis la lecture démarre ici. L'action existe aussi en mode télécommande, pour récupérer la lecture.
- **Envoyer** passe la lecture en cours à l'appareil choisi, qui l'accepte seul. Si cet appareil ne répond pas en 15 secondes, la lecture continue ici.
- L'envoi sans destinataire et son **Écouter ici** en deux gestes restent disponibles.
- La file transmise compte 200 pistes au plus. Au-delà, elle est réduite à une fenêtre autour de la piste en cours.

## Vérification attendue

- Conformité HTTP partagée : isolation par compte, conflit concurrent, refus du contrôle périmé, expiration, égalité du contrat servi. Exécuter sur Effect ; ne pas déclarer Go conforme sans exécution contre le fork réel.
- Chromium avec deux contextes authentifiés : transférer une vraie piste, constater l'arrêt sur la source, la reprise à la position confirmée et l'ordre de la file. Vérifier aussi une source qui ne répond plus, deux reprises concurrentes et un navigateur qui refuse la lecture automatique.
- La première modification du contrat et du schéma demandera une revue humaine avant fusion.
