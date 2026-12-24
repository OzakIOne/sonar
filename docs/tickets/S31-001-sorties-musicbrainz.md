# S31-001. Nouvelles sorties des artistes suivis, sans Lidarr

Statut : fait.

## Objectif

La page **Nouvelles sorties** fonctionne sur un serveur sans Lidarr, à partir de MusicBrainz. Décisions : [P9](../spec/features/P9-artist-follow.md).

## Lots

1. Migration `22_musicbrainz_releases`, réversible.
2. Identification de l'artiste et lecture de ses sorties sur MusicBrainz.
3. Boucle de fond réveillée par un suivi.
4. Fusion avec le calendrier Lidarr, contrat `FollowedRelease` et `FollowedArtistStatus.state`.
5. Page web : lien MusicBrainz, singles masqués, états par artiste, rechargement pendant la recherche.

## Critères d'acceptation

- Un suivi sans Lidarr amène les sorties de l'artiste sans autre action.
- Deux homonymes sans preuve : aucune sortie montrée, et la page le dit.
- MusicBrainz en panne : la page répond, l'artiste reste en attente, la reprise est automatique.
- `musicbrainz` absent de `SONAR_SEARCH_PROVIDERS` : aucun appel.

## Vérification

`pnpm check`, puis `pnpm conformance`.
