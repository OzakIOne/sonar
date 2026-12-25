# S23. Recherche unifiée : bibliothèque et services tiers

Statut : spécifié le 18 décembre 2026, livré par [S23-001](../../tickets/S23-001-recherche-locale-classee.md), [S23-002](../../tickets/S23-002-recherche-tiers-serveur.md) et [S23-003](../../tickets/S23-003-page-recherche-web.md). Décision : [ADR-0030](../../adr/0030-recherche-tiers.md).

## Parcours

Je tape « daft punk » dans la barre de recherche et je valide. La page **Recherche** (`/search?q=daft%20punk`) montre d'abord un **meilleur résultat** (l'artiste Daft Punk de ma bibliothèque), puis mes pistes, albums, artistes et tags correspondants, classés par pertinence. Sous la bibliothèque, la section **Ailleurs** a un onglet par service : **Deezer** puis **MusicBrainz**. L'onglet actif se charge seul, sans bloquer la bibliothèque. Une piste ou un album que je possède déjà porte « Dans ta bibliothèque » et mène à la page locale ; sinon **Acquérir** lance le téléchargeur adapté. Un service en panne affiche un message dans son onglet, sans toucher au reste.

## Décisions

### Bibliothèque (`GET /api/v1/search`)

- **Index plein texte** pour les albums (`albums_fts : title, artists`) et les artistes (`artists_fts : name`), en plus de `tracks_fts`. Tokenizer `unicode61 remove_diacritics 2` : « beyonce » trouve « Beyoncé ». Migration `15_search_index`, additive : elle crée les deux tables, leurs déclencheurs et les remplit depuis l'existant. Le retour arrière les supprime ; aucune donnée source n'est touchée.
- **Préfixe** : le dernier mot cherché est un préfixe (`daft pu` trouve « Daft Punk »), les autres sont exacts. S'applique aussi au filtre `q` de `/tracks`, `/albums` et `/artists`.
- **Pertinence** : sans `sort`, `/search` classe chaque liste par `bm25`, puis par identifiant pour la stabilité. `/tracks?q=` garde son tri par défaut.
- **Tags** : `tags` n'est plus toujours vide. Il reprend la recherche de `GET /tags?q=` (nom, slug ou alias) sans les tags masqués.
- **Meilleur résultat** : `topResult: { type, id } | null`. Un artiste dont le nom normalisé égale la requête, sinon un album dont le titre l'égale, sinon la première piste, sinon le premier album, artiste ou tag ; `null` si rien.
- **Filtres dans `q`** : un mot `champ:valeur` dont le champ appartient au [DSL](../01-domain.md#4-requêtes-dsl), ou `#slug` (raccourci de `tag:slug`), devient un filtre ; `-` le nie, `year:` vaut `released:`. Les mots restants forment le texte cherché. Les filtres gardent leur structure booléenne (`AND`, `OR`, `NOT`, parenthèses) même avec du texte : `(#rock OR #jazz) beatles` cherche « beatles » parmi les pistes rock ou jazz. Un opérateur laissé sans opérande par le retrait du texte disparaît (`beatles OR #jazz` vaut `#jazz`). Les albums et artistes gardés ont au moins une piste qui passe le filtre ; les tags ne sont cherchés que s'il reste du texte.
- **Filtre invalide** : une erreur `invalid_query` du DSL (valeur mal formée, parenthèse orpheline) rend des listes vides et `topResult: null` plutôt qu'un `422`, car la recherche se tape au fil de l'eau. Toute autre erreur remonte.

### Services tiers (`GET /api/v1/search/remote`)

- **Paramètres** : `q` (requis), `provider` (`deezer` ou `musicbrainz`, requis), `types` (`track`, `album`, `artist`, tous par défaut), `limit` (1 à 50, 10 par défaut). Aucune pagination : les services classent mieux que nous, on garde leur tête de liste.
- **Réponse** : `{ query, provider, tracks, albums, artists }`, trois tableaux de `RemoteTrack`, `RemoteAlbum`, `RemoteArtist`. Chaque élément porte `provider`, `providerId`, `url` (page publique sur le service), une image (`coverUrl` ou `imageUrl`), `ownedId` et, pour les pistes et albums, `acquisition`.
- **Deezer** : `GET {SONAR_DEEZER_API_URL}/search/{track|album|artist}?q=&limit=`, sans clé. Une piste Deezer n'a pas d'ISRC dans la recherche : `isrc: null`.
- **MusicBrainz** : `recording`, `release-group` et `artist` sur `{SONAR_MUSICBRAINZ_API_URL}` avec `fmt=json`. Pochette d'un release group : `https://coverartarchive.org/release-group/{id}/front-250`. `User-Agent` : `Sonar/<version> ( <SONAR_MUSICBRAINZ_CONTACT> )`. Un verrou partagé espace les appels d'une seconde.
- **Déjà possédé** : piste → ISRC égal ; sinon titre et artiste principal égaux après normalisation (sans casse ni accents). Album → titre et un artiste crédité égaux. Artiste → nom égal. `ownedId` pointe l'objet local.
- **Acquisition** : `{ via: "streamrip", reference: <url Deezer> }` pour une piste ou un album Deezer quand le plugin `streamrip` est chargé et expose `download` ; `{ via: "lidarr", reference: <MBID du release group> }` pour tout album MusicBrainz, même sans Lidarr configuré : la demande répond alors `503 provider_unavailable` et le web nomme les variables à renseigner ; sinon `null`. Le client appelle ensuite `POST /plugins/streamrip/actions/download` ou `POST /acquisition/requests { provider: "lidarr", providerId }`. L'acquisition reste réservée au propriétaire.
- **Cache** : 10 minutes en mémoire par `(provider, q normalisée, types, limit)`, au plus 500 entrées. `ownedId` et `acquisition` sont recalculés à chaque appel.
- **Configuration** : `SONAR_SEARCH_PROVIDERS` (liste séparée par des virgules, `deezer,musicbrainz` par défaut ; vide pour couper toute requête sortante), `SONAR_DEEZER_API_URL` (`https://api.deezer.com` par défaut), `SONAR_MUSICBRAINZ_API_URL` (`https://musicbrainz.org/ws/2` par défaut), `SONAR_MUSICBRAINZ_CONTACT` (adresse ou URL de contact, recommandée par MusicBrainz).

### Web

- La barre de recherche mène à `/search?q=` au lieu de `/library?q=`. La bibliothèque garde son propre filtre.
- La page affiche le meilleur résultat, puis jusqu'à 8 pistes, 12 albums, 12 artistes et 12 tags locaux, chaque section avec un lien « Tout voir » vers la vue filtrée existante.
- **Ailleurs** : onglets accessibles (`role="tablist"`) Deezer puis MusicBrainz. Seul l'onglet actif interroge le serveur ; le résultat reste en cache de requête au retour sur l'onglet.

## Erreurs et états

- `q` absent ou vide : `422 invalid_body`. `provider` inconnu ou `types` inconnu : `422 invalid_body`. `limit` hors bornes : `422 invalid_limit`.
- Fournisseur absent de `SONAR_SEARCH_PROVIDERS` : `503 provider_disabled` ; le web affiche « Ce service est désactivé sur ce serveur. »
- Service injoignable, en erreur HTTP, hors délai (8 s) ou réponse indécodable : `503 provider_unavailable` ; le web affiche « Service indisponible pour le moment. »
- Sans session : `401`.

## Hors périmètre

Spotify et Tidal (même interface, avec la CLI `secret`) ; acquisition d'une piste MusicBrainz par ISRC ; écoute d'extraits ; tolérance aux fautes de frappe ; recherche en direct pendant la frappe ; requêtes tierces depuis Subsonic.

## Vérification

- [Recherche locale](../../../apps/server-effect/src/library/search.test.ts) : accents, préfixe, classement, tags avec alias et sans tags masqués, meilleur résultat, filtres combinés au texte avec `OR` et négation, filtre invalide.
- [Découpage de `q`](../../../apps/server-effect/src/library/search-filters.test.ts) : texte, filtres, structure booléenne et opérateurs orphelins.
- [Migration](../../../apps/server-effect/src/db/migrate.test.ts) : `15_search_index` remplit les index depuis une base existante, puis s'annule et se rejoue.
- [Recherche tiers](../../../apps/server-effect/src/search/remote-search.test.ts) contre de faux serveurs Deezer et MusicBrainz : correspondance des champs, `ownedId`, `acquisition` selon streamrip et Lidarr, cache, fournisseur désactivé, panne, réponse indécodable.
- Web : [test de la page](../../../apps/web/src/effect-pages/search-page.test.ts) pour le meilleur résultat, les onglets, le message de panne et le bouton Acquérir.
