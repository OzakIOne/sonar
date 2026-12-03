# P4. Reprendre l'écoute sur un autre appareil

Statut : proposition. Voir l'[epic #1](https://github.com/OzakIOne/sonar/issues/1). Aucun changement de contrat, de base ou de déploiement à ce stade.

## Point de départ

Le [lecteur web](../../../apps/web/src/lib/player.ts) possède l'élément audio et sa file locale. Son chargement normal peut lancer la lecture ; la reprise distante aura besoin d'une préparation sans lecture. La restauration de file existante sert à l'annulation d'une action locale, pas au transfert.

L'[API commune](../contract/openapi.yaml) ne déclare pas de ressource de transfert. La [suite de conformité](../../../packages/conformance/README.md) devra tester le nouveau contrat contre les backends qui l'implémentent. Le travail Go reste séparé tant que le fork n'expose pas l'API Sonar.

## Premier parcours à valider

1. Depuis un second navigateur connecté au **même compte**, demander à reprendre la lecture en cours.
2. Reprendre la même piste avec sa file et la position capturée sur le premier navigateur. Cible : un écart maximal d'une seconde avec la position confirmée, hors temps de chargement.
3. Le premier navigateur coupe son audio et affiche quel appareil a repris la lecture. Il devient télécommande dans une tranche suivante. Le premier parcours ne transmet aucune commande à distance.

Les deux navigateurs lisent depuis le même serveur Sonar. Ils ne s'envoient ni audio, ni URL blob, ni droits d'accès. Le changement de navigateur n'altère pas les playlists ou les réglages locaux, notamment le volume, les raccourcis et le minuteur de sommeil. Un transfert ne partage rien avec un autre compte.

## Politique de transfert à choisir

- **Arrêt confirmé avant reprise (recommandé).** Le navigateur source doit confirmer que sa lecture est arrêtée avant que la destination démarre. Si la source ne répond pas, l'opération expire et la destination ne démarre pas. Pas de réussite annoncée si le réseau coupe pendant le transfert.
- **Reprise depuis le dernier état connu.** La destination peut prendre le contrôle sans confirmation en direct. Elle risque de repartir d'une position moins récente et les deux appareils peuvent jouer brièvement si la source ne reçoit pas l'ordre d'arrêt.

## Contraintes pour la première tranche

- Le lecteur reste propriétaire de l'audio. Le serveur arbitre les transferts pour le compte, jamais pour le navigateur à partir de son seul identifiant. Le navigateur destination relit les pistes via l'API avec sa propre session.
- Une commande en retard ne peut pas écraser un transfert plus récent. Deux destinations qui tentent de reprendre en même temps ne peuvent pas toutes deux réussir. Cette garantie concerne les lecteurs qui participent au transfert ; elle n'interdit pas la lecture locale indépendante sur deux appareils.
- Un fichier indisponible sur le serveur et une lecture automatique refusée par le navigateur donnent un retour explicite. Une piste téléchargée uniquement dans le navigateur source n'est pas transférable sans source serveur.
- La reprise distante n'est pas la restauration locale de la file. Elle ne modifie pas le comportement actuel quand aucun appareil ne demande de transfert.
- Les événements de présence, la télécommande, la reprise après crash et le transfert hors réseau ne font pas partie de cette première tranche. La solution devra pouvoir ajouter ces fonctions sans réécrire les identités ou la règle de concurrence.

## Esquisse si l'arrêt confirmé est retenu

Le serveur enregistre une offre, puis une demande temporaire pour une seule destination. La source coupe l'audio, annule tout chargement en cours et relève sa position. Sa confirmation valide la demande, la source et la version de contrôle dans une même transaction. Le serveur publie alors la file, la position finale et la nouvelle version au destinataire. Une réponse perdue se résout en relisant la demande ; un délai expiré ne prouve pas l'arrêt.

La destination prépare la piste à la position confirmée avant de la jouer. Si le navigateur impose un geste utilisateur, elle affiche **Lire**. Si la source s'est arrêtée mais que sa confirmation arrive après expiration, elle ne redémarre pas seule. Un échec après confirmation ne réactive pas non plus la source.

Une première tranche serveur peut tester ces transitions sans modifier le lecteur : lecture de l'état, création de la demande, confirmation avec instantané et expiration. Le flux de présence de P4 suit cette tranche ; le prototype peut relire l'état à intervalle borné pendant la demande seulement.

## Vérification attendue

- Conformité HTTP partagée : isolation par compte, conflit concurrent, refus du contrôle périmé, expiration, égalité du contrat servi. Exécuter sur Effect ; ne pas déclarer Go conforme sans exécution contre le fork réel.
- Chromium avec deux contextes authentifiés : transférer une vraie piste, constater l'arrêt sur la source, la reprise à la position confirmée et l'ordre de la file. Vérifier aussi une source qui ne répond plus, deux reprises concurrentes et un navigateur qui refuse la lecture automatique.
- La première modification du contrat et du schéma demandera une revue humaine avant fusion.
