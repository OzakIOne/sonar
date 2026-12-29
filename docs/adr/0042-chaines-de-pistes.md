# ADR-0042. Les chaînes de pistes appartiennent au compte

Statut : proposé le 29 décembre 2026, à la demande du propriétaire du projet. Spec : [S37](../spec/features/S37-chaines-de-pistes.md). Ticket : [S37-001](../tickets/S37-001-chaines-de-pistes.md).

## Contexte

Certaines pistes se fondent l'une dans l'autre : album mixé en continu, intro qui mène au morceau suivant, live. En lecture aléatoire, le mélange les sépare et casse la transition. Le mélange vit dans le client (`shuffledOrder`), et aucune donnée ne dit quelles pistes doivent rester ensemble.

## Décision

1. **Une chaîne est une suite ordonnée d'au moins deux pistes, propre à un compte.** Elle est stockée dans `track_chains` (`id`, `user_id`, `created_at`) et `track_chain_items` (`chain_id`, `user_id`, `position`, `track_id`). Une clé unique sur `(user_id, track_id)` limite une piste à une seule chaîne par compte. Supprimer une piste la retire de sa chaîne. Une chaîne réduite à moins de deux pistes est supprimée dans la même transaction. Supprimer le compte supprime ses chaînes.
2. **Le serveur stocke et le client applique.** `GET /api/v1/track-chains` renvoie toutes les chaînes du compte avec leurs pistes. Le client les charge une fois par session et les applique quand il mélange la file. Le serveur ne réordonne jamais rien.
3. **Seul le mélange de la file en tient compte.** La lecture dans l'ordre, la lecture manuelle, le fondu enchaîné, les salons, le mix hebdomadaire et l'API Subsonic ne changent pas.
4. **Les réglages des chaînes suivent le compte**, comme le thème : point d'entrée dans une chaîne et ajout des pistes absentes de la file. Ils vivent dans deux colonnes de `user_settings` et passent par `/api/v1/settings/track-chains`, sur le modèle de `/api/v1/settings/appearance`.

## Conséquences

La migration ajoute deux tables vides et deux colonnes à `user_settings` avec leur valeur par défaut, sans toucher aux lignes existantes. Elle s'annule en supprimant les tables et les colonnes. Les chaînes et les réglages créés depuis le déploiement sont alors perdues : sauvegarder la base avant tout retour arrière.

Le contrat gagne six opérations. Elles ne lisent et n'écrivent que les données du compte authentifié, sans identifiant de compte venu du client. Une revue humaine valide le contrat avant fusion, comme pour toute route liée à un compte.

## Alternatives écartées

- **Chaînes communes au serveur** : une transition relève souvent du goût, et il faudrait décider qui peut modifier la chaîne d'un autre membre.
- **Un tag « suivi de »** : un tag décrit la bibliothèque commune et ne porte pas d'ordre.
- **Un champ `Track.chain`** : il toucherait toutes les projections de `Track` pour une donnée que seul le lecteur utilise.
- **Le mélange côté serveur** : le mélange vit déjà dans le client, et la file n'est pas stockée côté serveur.
