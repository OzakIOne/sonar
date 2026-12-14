# Acquisition par Lidarr

Sonar délègue l'achat à une instance [Lidarr](https://github.com/lidarr/lidarr) quand le provider `lidarr` est configuré. La découverte affiche des albums, la demande surveille l'album et déclenche une recherche, l'import se fait par le scan Sonar une fois les fichiers déposés dans l'inbox.

## Configuration

Toutes les variables sont lues au démarrage, côté serveur.

| Variable | Rôle |
| --- | --- |
| `SONAR_LIDARR_URL` | Racine HTTP de Lidarr, sans `/api`. Exemple `http://lidarr:8686`. Vide = provider désactivé. |
| `SONAR_LIDARR_API_KEY` | Clé d'API Lidarr (`Settings → General → Security`). Obligatoire avec l'URL. |
| `SONAR_LIDARR_ROOT_FOLDER` | Dossier racine Lidarr où les albums sont importés. Il doit pointer vers le **même volume** que `SONAR_INBOX_DIR` côté Sonar. Vide = premier root folder renvoyé par Lidarr. |
| `SONAR_LIDARR_QUALITY_PROFILE_ID` | Profil qualité utilisé quand un artiste doit être ajouté. `0` = premier profil Lidarr. |
| `SONAR_LIDARR_METADATA_PROFILE_ID` | Idem pour le profil de métadonnées. |

Exemple `docker compose` :

```yaml
environment:
  SONAR_LIDARR_URL: http://lidarr:8686
  SONAR_LIDARR_API_KEY: ${LIDARR_API_KEY}
  SONAR_LIDARR_ROOT_FOLDER: /music/inbox
```

`/music/inbox` est le chemin **vu par Lidarr**. Sonar voit le même volume sous son propre chemin (`SONAR_INBOX_DIR`), généralement `/data/inbox`.

## Flux

1. `GET /api/v1/discover/search?q=...` interroge `album/lookup` et renvoie un résultat par album (`provider: lidarr`, `providerId` = MusicBrainz release-group id).
2. `POST /api/v1/acquisition/requests { provider: "lidarr", providerId }` crée la demande. Si l'album existe déjà en bibliothèque, la réponse est `200` avec une piste représentative (`errorCode: duplicate`).
3. Le pipeline : `resolving` (lookup) → `downloading` (ajout de l'artiste/album dans Lidarr + commande `AlbumSearch`) → attente des fichiers → `importing` (scan Sonar) → `done` avec `trackId`.
4. Annuler une demande (`POST /api/v1/acquisition/requests/{id}/cancel`) arrête le suivi et le job. Rien n'est supprimé dans Lidarr.

## Artistes suivis

Suivre un artiste ([P9](spec/features/P9-artist-follow.md)) passe par le même client : le propriétaire ajoute un artiste absent avec `monitored: true`, `monitorNewItems: "none"` et `addOptions.monitor: "none"`, sans recherche. Les nouvelles sorties viennent de `GET /api/v1/calendar?unmonitored=true&includeArtist=true`, filtrées sur les artistes suivis du compte. Lidarr absent ou injoignable : `503 provider_unavailable` sur `GET /api/v1/artist-follows/releases`, le suivi local reste enregistré.

## Limites assumées

- **Granularité album** : Lidarr raisonne en artiste/album, Sonar en piste. Un morceau isolé d'un album non possédé déclenche l'album entier.
- `trackId` pointe la première piste importée correspondant au titre d'album et à l'artiste ; les autres pistes restent visibles dans la bibliothèque.
- L'import n'attend qu'un état Lidarr (`statistics.trackFileCount`). Aucun fichier n'est servi par Lidarr à Sonar : le transfert passe par le volume partagé.
- Pas de retrait automatique de la file Lidarr à l'annulation, pas de suivi de la qualité (`quality_rejected` réservé).
- Délai d'attente : 30 minutes, sinon `provider_unavailable`.

## Tests

`apps/server-effect/src/acquisition/lidarr.test.ts` monte un faux Lidarr (HTTP local) et vérifie la découverte, l'ajout d'artiste (`addOptions.monitor=specificAlbum`), la commande `AlbumSearch`, et l'import réel d'un fichier dans la bibliothèque.
