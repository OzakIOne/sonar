# P6. Mix hebdomadaire

Statut : contrat et variante A validés. Le [récapitulatif annuel](P6-year-recap.md) est une autre fonctionnalité. Ce chantier ne dépend ni de P5 ni des comptes famille.

## Parcours

Depuis la carte **Mon mix de la semaine** dans **Découverte** ([variante A](../../prototypes/p6-weekly-mix.md#L5)), ouvrir la sélection pour trouver des pistes de sa bibliothèque proches de ses écoutes récentes. Lire cette sélection exige une action explicite. Consulter ou fermer le mix ne change ni la file courante, ni les favoris, ni les playlists.

## Proposition

- Un mix personnel par semaine ISO UTC. Le lundi à minuit est la borne exclusive ; le profil utilise les 56 jours précédents, au plus 1 000 écoutes admissibles par date puis identifiant décroissants. Les dates sont comparées en tant qu'instants, y compris les entrées historiques avec fraction de seconde ou décalage. Une écoute est admissible si elle atteint le seuil local du scrobble ; sa livraison à un service externe ne compte pas.
- Les 12 meilleurs tags visibles de genre et d'humeur servent de signal. Chaque piste écoutée compte une fois par tag, avec héritage album et artistes, sans expansion des parents. Une piste que le compte a notée 4 ou 5 compte double ; notée 1 ou 2, elle sort du profil et du mix avant les bornes de 1 000 écoutes et 2 000 pistes ([S29](S29-notes-et-favoris.md)). Les égalités du profil se départagent par identifiant de tag.
- Évaluer jusqu'à 2 000 pistes locales non manquantes ajoutées avant le lundi, par date d'ajout décroissante puis identifiant croissant. Écarter les pistes ayant une écoute enregistrée par le compte pendant les 28 jours précédents, même sous le seuil du profil ou hors de son échantillon. Additionner les poids des tags correspondants, écarter les scores nuls, puis départager par identifiant de piste. Garder jusqu'à 30 titres sans doublon. Le choix du pool limite le coût du classement, mais ne couvre pas toute une grosse bibliothèque.
- Si aucun tag retenu n'est disponible, indiquer un signal insuffisant ; si le profil existe mais n'a pas de résultat, expliquer l'absence de candidat. À données identiques le résultat ne bouge pas. Des écoutes antidatées, des tags modifiés ou des suppressions peuvent faire évoluer la sélection dans la même semaine.
- Pas de découverte distante, d'acquisition, de publication, d'envoi des écoutes à un service externe, de cache persistant ou de job planifié dans la première tranche.

## Piste de vérification

- Construire deux comptes avec des historiques distincts ; comparer les mixes sans partager les données d'écoute. Un appel sans session doit être refusé si une route dédiée est retenue.
- Figer la date de test : vérifier le changement de semaine, les bords de fenêtre, l'héritage des tags, les égalités, l'exclusion des pistes manquantes et l'absence de doublons.
- Vérifier les états prêt, sans signal, sans candidat, erreur. Vérifier qu'un clic de lecture met les pistes dans le bon ordre et que consulter seul le mix ne lance pas l'audio.
## Choix d'architecture proposé

La réutilisation de l'historique, des tags de piste et de la recherche fournit une approximation sans nouvelle route. Elle demande de paginer les écoutes et de charger plusieurs pistes ; la recherche élargit aussi les correspondances aux descendants des tags. Elle ne donne donc pas le même classement et rend plus difficile de borner le coût du parcours.

Le [contrat approuvé](../contract/openapi.yaml) agrège côté serveur et ne transmet que la semaine, l'état et un résumé des pistes. Aucun chemin source, historique, score intermédiaire ou donnée d'un autre compte n'est renvoyé.
