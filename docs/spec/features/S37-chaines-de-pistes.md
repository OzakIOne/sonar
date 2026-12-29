# S37. Chaînes de pistes

Statut : spécifié le 29 décembre 2026. Décision : [ADR-0042](../../adr/0042-chaines-de-pistes.md). Ticket : [S37-001](../../tickets/S37-001-chaines-de-pistes.md).

## Parcours

- Depuis le menu d'une piste, je choisis « Enchaîner… ». Une fenêtre montre la chaîne de la piste, ou une nouvelle chaîne qui la contient. J'ajoute la piste suivante de l'album d'un clic, ou toute autre piste par la recherche. Je réordonne, je retire une piste ou je supprime la chaîne.
- En lecture aléatoire, quand le mélange tombe sur une piste d'une chaîne, les pistes de la chaîne s'enchaînent dans leur ordre.
- Quand je lance moi-même une piste d'une chaîne, elle joue seule. Un toast propose « Jouer l'enchaînement ».
- Pendant une chaîne, un bouton « Passer l'enchaînement » à côté de « Suivant » saute à la première piste après elle.
- Dans la file, un symbole de lien relie les pistes enchaînées.
- Réglages › Lecture liste mes chaînes, avec le nombre de pistes et un bouton de suppression.

## Contrat

- `GET /api/v1/track-chains` → `200 { items: TrackChain[] }`. `TrackChain = { id, tracks: Track[], createdAt }`, pistes dans l'ordre.
- `POST /api/v1/track-chains` `{ trackIds }` → `201 TrackChain`.
- `PUT /api/v1/track-chains/{chainId}` `{ trackIds }` remplace toute la suite → `200 TrackChain`.
- `DELETE /api/v1/track-chains/{chainId}` → `204`, idempotent.
- `trackIds` contient de 2 à 50 identifiants distincts, sinon `422 invalid_body`. Une piste inconnue : `404 track_not_found`. Une piste déjà dans une autre chaîne du compte : `409 track_already_chained`. Une chaîne inconnue ou d'un autre compte : `404 track_chain_not_found`.
- `GET /api/v1/settings/track-chains` → `200 { entry, complete }`, avec `entry` valant `start` ou `track` (défaut `start`) et `complete` un booléen (défaut `true`). `PUT` sur le même chemin : un champ omis garde sa valeur, une valeur hors liste donne `422 invalid_body`, la réponse est `200` avec les réglages stockés.
- Session ou jeton requis (`401`). Les mutations demandent le jeton CSRF avec une session (`403`) et la portée `write` avec un jeton.

## Mélange

Les réglages suivent le compte : tout navigateur connecté au même compte applique les mêmes. Le client mélange les pistes de la file, puis parcourt l'ordre obtenu. Quand il rencontre une piste d'une chaîne qui n'a pas encore été placée, il place à sa suite les autres pistes de la chaîne, selon le réglage :

- **Depuis le début** (par défaut) : toutes les pistes de la chaîne pas encore placées, de la première à la dernière.
- **Piste seule** : seule la première piste d'une chaîne entraîne les autres. Une autre piste tirée joue seule, sans tenir compte de la chaîne.

Une piste placée n'est jamais placée deux fois. La piste choisie pour démarrer un mélange suit la même règle.

Le réglage **Compléter les chaînes** (activé par défaut) ajoute à la file les pistes d'une chaîne qui n'y sont pas. Désactivé, seules les pistes déjà présentes sont regroupées.

Désactiver le mélange rend l'ordre d'origine de la file, sans les pistes ajoutées par une chaîne. Ajouter une piste à une file mélangée applique la même règle à sa chaîne.

## Lecture

- Le fondu enchaîné et la lecture sans coupure gardent les réglages de l'utilisateur.
- « Suivant » passe à la piste suivante, même dans une chaîne. « Passer l'enchaînement » n'apparaît que si la piste courante est suivie, dans l'ordre de lecture, d'au moins une piste de sa chaîne. Il saute à la première piste qui n'en fait pas partie, ou arrête la lecture en fin de file selon le mode de répétition.
- Le toast de lecture manuelle s'affiche au plus une fois par piste lancée. Son action place la chaîne entière depuis sa première piste à la position courante et lance la première piste.
- Les chaînes et leurs réglages sont chargés à la connexion et après chaque modification. Si le chargement échoue, le lecteur mélange sans chaînes et ne bloque pas la lecture.

## Hors périmètre

Pas de suggestion automatique de chaînes, de chaîne commune à plusieurs comptes, d'effet sur les salons, le mix hebdomadaire, les règles de playlist ou l'API Subsonic, ni de réglage propre à un appareil.
