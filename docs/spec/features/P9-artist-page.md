# P9. Page artiste enrichie

Statut : livré par [S21-001](../../tickets/S21-001-artist-overview.md) et [S21-003](../../tickets/S21-003-artist-page-web.md). Le suivi d'artiste et les nouveautés sont une autre fonctionnalité : [P9-artist-follow](P9-artist-follow.md).

## Parcours

Depuis une piste, un album ou la liste des artistes, j'ouvre la page d'un artiste. L'en-tête montre combien d'albums et de morceaux j'en possède, leur durée totale et combien de fois je les ai écoutés. **Lire** et **Aléatoire** lancent ses morceaux. Je vois ensuite ses morceaux les plus écoutés par moi, sa discographie rangée par type de sortie, les albums où il n'apparaît que sur quelques pistes, puis des artistes proches calculés depuis ma bibliothèque. Rien ne vient d'un service externe.

## Données réellement disponibles

Le schéma ([schema.sql](../../../packages/contract/db/schema.sql)) donne, pour un artiste : `album_artists` (crédit d'album), `track_artists` (crédit de piste), `albums.release_type` (`album`, `single`, `ep`, `compilation`, `soundtrack`, `live`), `tracks.duration_ms`, `plays` (écoutes par compte), `artist_tags`, `album_tags` et `track_tags`. Il n'y a ni biographie, ni popularité globale, ni image d'artiste distante : la page n'en affiche pas.

## Règles

- Une seule route agrégée `GET /api/v1/artists/{artistId}/overview` ; `GET /api/v1/artists/{artistId}` reste inchangée. Artiste inconnu : `404 artist_not_found`.
- **Statistiques** : `albumCount` compte les albums crédités à l'artiste (`album_artists`), `trackCount` les pistes créditées (`track_artists`) **non manquantes**, `durationMs` la somme de leurs durées, `playCount` et `lastPlayedAt` les écoutes du **compte connecté** sur ces mêmes pistes. Une piste marquée manquante (`tracks.missing = 1`) ne compte dans aucune de ces valeurs, comme dans les morceaux les plus écoutés. Les écoutes d'un autre compte ne comptent jamais.
- **Morceaux les plus écoutés** : au plus 10 pistes non manquantes de l'artiste écoutées au moins une fois par le compte, par nombre d'écoutes décroissant, puis dernière écoute décroissante, puis identifiant. Liste vide sans historique : la page affiche alors les morceaux de l'artiste.
- **Discographie** : les albums crédités sont rangés en `albums` (types `album`, `live`, `soundtrack`), `singlesAndEps` (`single`, `ep`) et `compilations` (`compilation`). `appearsOn` liste les albums dont une piste crédite l'artiste sans que l'album le crédite. Chaque groupe est trié par année décroissante, date de sortie décroissante, titre puis identifiant. Les albums gardent leur `releaseType`, donc un album live reste identifiable.
- **Artistes proches** : au plus 8 artistes, l'artiste lui-même exclu. Deux signaux locaux : les tags visibles partagés (`sharedTagCount`, profil d'un artiste = tags de l'artiste, de ses albums crédités et de ses pistes créditées, sans expansion des parents, tags cachés exclus) et les jours d'écoute communs (`coListenDays`, jours UTC où le compte a écouté les deux artistes). Pour borner le coût, la recherche part seulement des **10 tags visibles les plus spécifiques** de l'artiste, c'est-à-dire ceux qui portent le moins d'assertions dans la bibliothèque (artistes, albums et pistes confondus, égalités par identifiant) : un tag très large comme « pop » ne domine donc pas. Les co-écoutes ne regardent que les **365 derniers jours** et seulement les jours où l'artiste lui-même a été écouté. Score = somme des deux ; score nul exclu ; égalités départagées par tags partagés, puis nom, puis identifiant. Les co-écoutes ne regardent que le compte connecté.
- `followed` indique si le compte suit l'artiste ([P9-artist-follow](P9-artist-follow.md)).
- **Lire / Aléatoire** reste côté client : la page charge jusqu'à 200 pistes de l'artiste (`GET /tracks?artistId=`) et les passe aux actions de collection existantes. Aucune nouvelle route de lecture.

## Erreurs et états

- Chargement : squelette de l'en-tête et des listes. Échec de l'agrégat : l'état « artiste introuvable » pour `404`, une erreur réessayable sinon.
- Groupe vide : non affiché. Aucun artiste proche : section absente.

## Hors périmètre

Biographie, images ou popularité tirées d'un service externe ; recommandations hors bibliothèque ; tri ou pagination de la discographie ; modification de `GET /artists/{id}`.

## Vérification

- [Test HTTP](../../../apps/server-effect/src/http/artist-overview.test.ts) : statistiques sans pistes manquantes, isolation entre comptes, classement des morceaux, groupes de discographie, « apparaît sur », artistes proches (tag large écarté, co-écoute de plus de 365 jours ignorée) et `404`.
- Conformité : la réponse de l'agrégat sur la bibliothèque de fixtures valide le schéma OpenAPI.
- Web : le [test de la page](../../../apps/web/src/effect-pages/artist-detail.test.ts) rend l'en-tête, les groupes, les artistes proches et le bouton **Suivre** à libellé fixe avec `aria-pressed`.
