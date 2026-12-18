# ADR-0030 — Recherche tiers par fournisseurs de métadonnées

Statut : accepté le 18 décembre 2026. Porte à double sens : un fournisseur est un module derrière l'interface `SearchProvider`, et `SONAR_SEARCH_PROVIDERS=` (vide) coupe toute requête sortante sans toucher au contrat ni à la base.

## Contexte

La recherche ne couvre que la bibliothèque. `GET /discover/search` existe, mais ne branche que le manifeste de test et Lidarr ; `qobuz`, `deezer` et `youtube` y répondent `503`. Les plugins `streamrip` et `yt-dlp` savent télécharger, chacun avec sa propre action `search`, sans lien avec la recherche du client. Chercher un titre absent oblige donc à ouvrir un autre service, copier un lien et le coller dans un plugin.

Deux familles de services existent : ceux qui **téléchargent** (streamrip, yt-dlp, Lidarr), qui demandent des identifiants et une décision explicite, et ceux qui **décrivent** le catalogue mondial (Deezer, MusicBrainz, Spotify, Tidal). Seuls les seconds ont leur place dans une recherche lancée à chaque requête.

## Décision

1. Une interface serveur `SearchProvider` : `search({ query, types, limit }) → { tracks, albums, artists }`. Deux implémentations livrées : **Deezer** (API publique sans clé) et **MusicBrainz** (API publique, une requête par seconde, `User-Agent` identifiant le serveur).
2. Une route distincte, `GET /api/v1/search/remote?q=&provider=&types=&limit=`, un fournisseur par appel : un service lent ou en panne ne retarde ni la recherche locale ni l'autre service. `GET /discover/search` reste la recherche d'acquisition piste par piste.
3. Le serveur marque chaque résultat **déjà possédé** (`ownedId`) et décrit **comment l'acquérir** (`acquisition: { via, reference }` ou `null`) : lien Deezer → plugin `streamrip` s'il est chargé ; release group MusicBrainz → Lidarr s'il est configuré. Rien n'est téléchargé sans clic.
4. Cache mémoire de 10 minutes par `(provider, q, types, limit)` ; MusicBrainz passe par un verrou qui espace ses appels d'au moins une seconde.
5. Les URL de base et la liste des fournisseurs actifs viennent de la configuration (`SONAR_SEARCH_PROVIDERS`, `SONAR_DEEZER_API_URL`, `SONAR_MUSICBRAINZ_API_URL`, `SONAR_MUSICBRAINZ_CONTACT`) ; les tests utilisent de faux serveurs HTTP.

## Conséquences

- Le texte cherché quitte le serveur vers Deezer et MusicBrainz. C'est une fuite de données d'usage : un serveur qui la refuse vide `SONAR_SEARCH_PROVIDERS`, et la page n'affiche alors que la bibliothèque.
- Spotify et Tidal s'ajouteront comme deux nouveaux `SearchProvider`, avec leurs identifiants dans la CLI `secret` ; l'enum `SearchProviderName` du contrat grandit d'une valeur chacun.
- Une piste MusicBrainz n'a pas de téléchargeur direct : elle reste sans `acquisition` dans cette tranche.
- La détection « déjà possédé » repose sur l'ISRC pour les pistes et sur le titre et l'artiste normalisés pour les albums et les artistes, comme le doublon d'acquisition.

## Alternatives écartées

- **Étendre `GET /discover/search`** : sa réponse est une liste plate de pistes acquérables, consommée par la page Découverte ; y ajouter albums et artistes casserait le contrat existant.
- **Une seule route qui interroge tous les services** : la latence serait celle du plus lent (MusicBrainz) et une panne masquerait tout.
- **Passer par les actions `search` des plugins** : elles exigent des identifiants de téléchargement (ARL Deezer, compte Qobuz) pour un simple affichage, et s'exécutent en série dans le host.
- **Spotify d'abord** : exige un identifiant d'application et un secret, et ses conditions interdisent de mêler son catalogue à un téléchargeur.
