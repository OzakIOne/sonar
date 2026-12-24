# S29. Notes, et favoris d'album et d'artiste

Statut : spécifié le 24 décembre 2026. Décision : [amendement de l'ADR-0018](../../adr/0018-subsonic-api.md#amendement-du-24-décembre-2026--notes-et-étoiles-dans-apiv1). Ticket : [S29-001](../../tickets/S29-001-notes-et-favoris.md).

## Parcours

Dans le lecteur, sur une page album ou sur une page artiste, je mets une note de 1 à 5 ou un favori. **Albums** et **Artistes** ont un bouton **Favoris** qui ne montre que les miens. Une règle de playlist peut dire `rating>=4`.

## Annotations

- `GET /api/v1/annotations/{targetType}/{targetId}` rend `favorite` et `rating` (`null` sans note) d'une piste, d'un album ou d'un artiste, pour le compte qui lit.
- `PATCH` change `favorite`, `rating` ou les deux ; `rating: null` efface la note. Le champ absent ne bouge pas. La réponse porte l'état complet.
- Erreurs : `401` sans session ; `403` sans jeton CSRF ; `404 not_found` type ou objet inconnu ; `422 invalid_body` corps vide, champ inconnu ou note hors de 1 à 5.
- Une annotation est privée : aucun autre compte ne la lit, propriétaire du serveur compris.
- Les clients Subsonic écrivent et lisent les mêmes valeurs. Le favori de piste est celui de [P0](P0-track-favorites.md).
- `GET /api/v1/albums` et `GET /api/v1/artists` acceptent `favorite=true`.

## Effets d'une note de piste

| Où | Note 1 ou 2 | Note 4 ou 5 |
| --- | --- | --- |
| [Mix de la semaine](P6-weekly-mix.md) | absente du mix et du profil | compte double dans le profil |
| [Recommandations](P11-recommendations.md) | ni proposée ni amorce | sans effet |
| [Pistes similaires](P2-similar-radio.md), radio, lecture automatique | jamais proposée | sans effet |

- Règles : `rating:5`, `rating>=4`, `rating:3..5`, `sort:rating-`. Une piste sans note ne correspond à aucune comparaison ; `-rating>=1` trouve les pistes sans note.
- La note d'un album ou d'un artiste ne se transmet pas à ses pistes et ne change aucune proposition.

## Limites

- La note d'une piste se voit et se change dans le lecteur seulement, pour le morceau en cours ; les listes ne la montrent pas.
- `averageRating` n'est toujours pas servi aux clients Subsonic.

## Hors périmètre

Demi-étoiles, notes partagées entre comptes ou entre serveurs reliés, tri des albums et des artistes par note.
