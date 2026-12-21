# Réordonner une playlist manuelle

Statut : livré par [S7-004](../../tickets/S7-004-playlist-order.md).

Dans une playlist manuelle, **Monter** et **Descendre** déplacent un morceau d'une place parmi les lignes affichées. Le contrôle reste sur le même morceau après le déplacement. Une annonce indique sa nouvelle position. La première et la dernière ligne ne proposent que les déplacements possibles.

## Règles

- Le client utilise le PATCH de position déjà défini par OpenAPI. Il déplace uniquement le morceau choisi. Aucun morceau n'est supprimé ou réajouté. L'origine, la date d'ajout et la personne qui a ajouté le morceau restent inchangées.
- Après confirmation du serveur, la page recharge son ordre. Après rechargement complet, l'ordre de la liste et celui de la lecture correspondent à l'ordre enregistré.
- En cas d'échec, la liste conserve l'ordre confirmé et annonce l'échec. La page n'envoie pas de deuxième déplacement tant qu'elle n'a pas confirmé l'ordre du premier. Si deux positions ne laissent aucun rang distinct entre elles, signaler que le déplacement est indisponible plutôt que réécrire d'autres pistes.
- Les playlists automatiques et hybrides n'affichent pas ces contrôles. Leur règle et leurs épingles ne changent pas.

## Hors périmètre

Pas de réorganisation entre playlists, de verrou entre pages, onglets ou appareils, de modification de la pagination, de nouvelle opération HTTP ni de migration. Le clavier et les boutons couvrent le premier parcours ; le glisser-déposer est un suivi si nécessaire.
