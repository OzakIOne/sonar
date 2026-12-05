# P6. Mix hebdomadaire

Statut : cadrage. Le [récapitulatif annuel](P6-year-recap.md) est une autre fonctionnalité. Ce chantier ne dépend ni de P5 ni des comptes famille.

## Parcours

Sur **Découverte**, ouvrir **Mon mix de la semaine** pour trouver des pistes de sa bibliothèque proches de ses écoutes récentes. Lire cette sélection exige une action explicite. Consulter ou fermer le mix ne change ni la file courante, ni les favoris, ni les playlists.

## Proposition

- Un mix personnel par semaine ISO UTC, à partir des 28 jours complets précédant le lundi. L'historique est toujours limité au compte de la session. Cette fenêtre exclut les écoutes de la semaine en cours : deux consultations à la même semaine utilisent la même période.
- Les tags effectifs des pistes écoutées servent de signal, y compris les tags hérités pertinents. La bibliothèque et les tags peuvent changer : à données identiques le résultat ne bouge pas, mais retirer une piste de la bibliothèque la retire du mix.
- Privilégier la redécouverte de pistes de la bibliothèque peu ou pas écoutées dans la fenêtre. Quand le signal ne suffit pas, expliquer le cas et renvoyer vers la bibliothèque ; pas de recommandation à partir des écoutes d'un autre compte.
- Pas de découverte distante, d'acquisition, de publication, d'envoi des écoutes à un service externe, de cache persistant ou de job planifié dans la première tranche.

## Piste de vérification

- Construire deux comptes avec des historiques distincts ; comparer les mixes sans partager les données d'écoute. Un appel sans session doit être refusé si une route dédiée est retenue.
- Figer la date de test : vérifier le changement de semaine, les bords de fenêtre, l'héritage des tags, les égalités, l'exclusion des pistes manquantes et l'absence de doublons.
- Vérifier les états prêt, sans signal, sans candidat, erreur. Vérifier qu'un clic de lecture met les pistes dans le bon ordre et que consulter seul le mix ne lance pas l'audio.
- Comparer une approche qui réutilise le contrat actuel avec un agrégat serveur avant d'ajouter une route. Si une nouvelle opération est nécessaire, la faire relire avant l'implémentation.
