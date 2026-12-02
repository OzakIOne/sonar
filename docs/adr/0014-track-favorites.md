# ADR-0014. Les favoris appartiennent au compte

Statut : proposé. Le schéma public, le retrait du filtre et la migration requièrent une revue humaine avant fusion.

## Contexte

Le DSL accepte `special:favorite` et `special:downloaded`, mais le serveur renvoie une liste vide pour ces deux filtres. La bibliothèque est commune aux comptes. Le navigateur stocke les pistes téléchargées dans son propre cache, que le serveur ne peut pas interroger. L'[issue #1](https://github.com/OzakIOne/sonar/issues/1) demande de rendre les favoris utilisables et de retirer le filtre trompeur.

## Décision proposée

Stocker les favoris dans `track_favorites`. Chaque ligne contient `user_id`, `track_id` et `created_at`. Une clé unique sur `(user_id, track_id)` interdit les doublons. Les clés étrangères vers `users` et `tracks` suppriment la relation si l'une de ses cibles est supprimée. Le champ `Track.favorite` et le filtre `special:favorite` utilisent cette même relation.

Ne pas utiliser un tag « favori » : un tag décrit la bibliothèque commune, alors qu'un favori relève du compte. Ne pas utiliser le cache du lecteur comme source : un favori doit rester accessible après rechargement et depuis un autre appareil.

Retirer `special:downloaded` du contrat et du parseur. Ne pas convertir les règles existantes : ni un filtre toujours faux ni la suppression du prédicat ne décrit les téléchargements d'un appareil. Conserver les expressions et contrôler leur compatibilité avant activation, selon la [spec P0](../spec/features/P0-track-favorites.md).

## Conséquences

La migration ajoute une table vide sans modifier les lignes existantes. Avant la migration d'une base déployée, prendre une sauvegarde SQLite cohérente, y compris les transactions validées en mode WAL. Vérifier la restauration sur une copie. Avant tout retour arrière après activation, conserver une sauvegarde de la base migrée pour ne pas perdre les favoris ajoutés depuis le déploiement.

Le contrat reste commun aux deux backends. Le fork Go implémente le comportement dans son propre stockage et exécute la même suite de conformité. Un résultat vert sur le backend Effect ne vaut pas validation du fork.
