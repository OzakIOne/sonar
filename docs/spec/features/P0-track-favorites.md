# P0. Favoris de piste

Statut : livré sur `main` (`d8d0f2c4`), couvert par la conformité et les tests navigateur. La mise en service d'une instance reste soumise à l'approbation de l'exploitant. Voir l'[issue #1](https://github.com/OzakIOne/sonar/issues/1) et l'[ADR-0014](../../adr/0014-track-favorites.md). L'inventaire des règles `special:downloaded` et l'essai de restauration sont consignés dans le [relevé de vérification](../../favorites-upgrade-check.md).

## Parcours

- Pendant l'écoute, je peux ajouter la piste à mes favoris ou l'en retirer depuis le dock. Le bouton indique l'état confirmé par le serveur.
- Après avoir rechargé la page, je retrouve l'état de la piste courante. Sur un autre appareil, je retrouve mes favoris après connexion au même compte.
- Je peux exécuter `special:favorite` dans l'inspecteur ou l'utiliser dans une règle de playlist. Seules mes pistes favorites correspondent. La négation `-special:favorite` correspond aux autres pistes.

## Règles métier

- Un favori associe un compte à une piste de la bibliothèque. Il ne concerne ni l'album ni les autres comptes. Un membre et le propriétaire du serveur peuvent chacun gérer leurs favoris.
- `Track.favorite` est un booléen obligatoire dans chaque représentation HTTP de `Track`. Sa valeur dépend du compte qui lit la piste. Une règle de playlist s'évalue pour le propriétaire de la playlist.
- `PUT /api/v1/tracks/{trackId}/favorite` ajoute le favori. Répéter l'appel conserve l'horodatage initial. `DELETE` sur le même chemin retire le favori. Répéter l'appel ne change rien. Les deux opérations répondent `204` sans corps si la piste existe.
- Les mutations utilisent la session du compte et son jeton CSRF. Aucun identifiant de compte ne vient du client. Sans session, le serveur répond `401`. Sans jeton CSRF valide, il répond `403`. Une piste inconnue produit `404 track_not_found` pour les deux opérations.
- Le dock affiche un bouton accessible avec un état pressé, un retour pendant la requête et un message traduit en cas d'échec. Tant que l'état n'est pas connu, le bouton ne présente pas un faux état « non favori ». Si la piste ou le compte change pendant une requête, la réponse ne change pas le bouton de la nouvelle piste ou du nouveau compte.
- `special:downloaded` n'est plus un filtre serveur. Une tentative d'exécution produit `422 invalid_query` avec le champ numérique `position`, index du premier caractère du prédicat invalide à partir de zéro. Le téléchargement audio et la lecture hors ligne ne changent pas.

## Compatibilité des règles sauvegardées

Le déploiement n'efface ni ne réécrit les règles de playlist et les vues sauvegardées. Avant activation sur une base existante, recenser les expressions qui utilisent `special:downloaded`, y compris sa forme négative. S'il en existe, ne pas activer sans un plan de correction examiné par l'exploitant. Supprimer automatiquement le prédicat peut élargir une sélection. Une expression concernée qu'on tente d'exécuter sur la nouvelle version reçoit l'erreur ci-dessus, jamais un résultat vide présenté comme valide.

Les playlists et vues concernées restent visibles et modifiables. Leurs métadonnées peuvent changer sans modifier l'expression. Pour une playlist avec une règle invalide, les compteurs valent zéro et la résolution renvoie `422`. Le serveur refuse une nouvelle expression invalide sans enregistrer le reste de la modification.

Une règle existante avec `special:favorite` commence à correspondre dès que son propriétaire ajoute des favoris. Le déploiement ne crée aucun favori.

## Hors périmètre

Pas de bouton de rejet, de page de favoris dédiée, de mutation hors ligne, de synchronisation des files, ni de conversion automatique des « J'aime » importés de YouTube Music.
