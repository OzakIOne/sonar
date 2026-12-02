# Réordonner une playlist manuelle

Dans une playlist manuelle, **Monter** et **Descendre** déplacent un morceau d'une place parmi les lignes affichées. Le contrôle reste sur le même morceau après le déplacement. Une annonce indique sa nouvelle position. La première et la dernière ligne ne proposent que les déplacements possibles.

## Règles

- Le client utilise le PATCH de position déjà défini par OpenAPI. Il déplace uniquement le morceau choisi. Aucun morceau n'est supprimé ou réajouté. L'origine, la date d'ajout et la personne qui a ajouté le morceau restent inchangées.
- Après confirmation du serveur, la page recharge son ordre. Après rechargement complet, l'ordre de la liste et celui de la lecture correspondent à l'ordre enregistré.
- En cas d'échec, la liste conserve l'ordre confirmé et annonce l'échec. Ne pas envoyer un deuxième déplacement tant que l'ordre du premier n'est pas confirmé.
- Les playlists automatiques et hybrides n'affichent pas ces contrôles. Leur règle et leurs épingles ne changent pas.

## Hors périmètre

Pas de réorganisation entre playlists, de modification de la pagination, de nouvelle opération HTTP ni de migration. Le clavier et les boutons couvrent le premier parcours ; le glisser-déposer est un suivi si nécessaire.
