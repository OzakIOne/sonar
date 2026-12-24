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

Le propriétaire vérifie ces réglages dans **Réglages → Bibliothèque → Services externes** ([S31](spec/features/S31-etat-des-services.md)) : état, version et dossier racine, sans jamais la clé. Sans `SONAR_LIDARR_URL`, il y saisit l'adresse, la clé et le dossier racine ; la clé est chiffrée en base ([ADR-0037](adr/0037-reglages-des-services-en-base.md)). Une variable réglée gagne toujours sur la saisie.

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
3. Le pipeline : `resolving` (lookup) → `downloading` (artiste absent : `POST /api/v1/album` ajoute l'album suivi avec son artiste ; artiste présent : l'album est passé suivi ; puis commande `AlbumSearch`) → attente des fichiers → `importing` (scan Sonar) → `done` avec `trackId`.
4. Annuler une demande (`POST /api/v1/acquisition/requests/{id}/cancel`) arrête le suivi et le job. Rien n'est supprimé dans Lidarr.

## Artistes suivis

Suivre un artiste ([P9](spec/features/P9-artist-follow.md)) passe par le même client : le propriétaire ajoute un artiste absent avec `monitored: true`, `monitorNewItems: "none"` et `addOptions: { monitor: "unknown", albumsToMonitor: [] }`, sans recherche. `monitor: "none"` ferait passer Lidarr l'artiste à `monitored: false`. Les nouvelles sorties viennent de `GET /api/v1/calendar?unmonitored=true&includeArtist=true`, filtrées sur les artistes suivis du compte. MusicBrainz les complète. Lidarr absent ou injoignable et MusicBrainz coupé : `503 provider_unavailable` sur `GET /api/v1/artist-follows/releases`, le suivi local reste enregistré.

## Limites assumées

- **Granularité album** : Lidarr raisonne en artiste/album, Sonar en piste. Un morceau isolé d'un album non possédé déclenche l'album entier.
- `trackId` pointe la première piste importée correspondant au titre d'album et à l'artiste ; les autres pistes restent visibles dans la bibliothèque.
- L'import n'attend qu'un état Lidarr (`statistics.trackFileCount`). Aucun fichier n'est servi par Lidarr à Sonar : le transfert passe par le volume partagé.
- Pas de retrait automatique de la file Lidarr à l'annulation, pas de suivi de la qualité (`quality_rejected` réservé).
- Échec d'import : à chaque sondage, `GET /api/v1/queue/details?albumIds=<id>` ; un élément en `trackedDownloadState: importFailed` ou `failed` termine la demande tout de suite en `import_failed`, et la raison de Lidarr (par exemple « unsupported extension: '.rar' ») devient le `message` du job.
- Délai d'attente : 30 minutes, sinon `provider_unavailable`.

## Tests

`apps/server-effect/src/acquisition/lidarr.test.ts` monte un faux Lidarr (HTTP local) et vérifie la découverte, l'ajout de l'album avec son artiste (`POST /api/v1/album`, `artist.addOptions.monitor=existing`), la commande `AlbumSearch`, et l'import réel d'un fichier dans la bibliothèque. Le faux refuse un `monitor` absent de l'énumération `MonitorTypes` de Lidarr, comme le vrai.

`apps/server-effect/src/acquisition/lidarr.smoke.test.ts` rejoue découverte et demande contre un vrai Lidarr, puis vérifie dans Lidarr que l'album est suivi et qu'une `AlbumSearch` est partie. Il est ignoré tant que `SONAR_LIDARR_SMOKE_URL` et `SONAR_LIDARR_SMOKE_API_KEY` sont vides ; `SONAR_LIDARR_SMOKE_ROOT_FOLDER` et `SONAR_LIDARR_SMOKE_QUERY` sont facultatifs. Un Lidarr jetable suffit, sans indexeur ni client de téléchargement :

```sh
docker run -d --name sonar-lidarr-test -p 127.0.0.1:8686:8686 \
  -v /tmp/sonar-lidarr/config:/config -v /tmp/sonar-lidarr/music:/music \
  lscr.io/linuxserver/lidarr:latest
```

Créer le dossier racine `/music` dans Lidarr, puis lancer le test depuis la racine du dépôt avec la clé d'API lue dans `config.xml`, jamais écrite dans un fichier :

```sh
SONAR_LIDARR_SMOKE_URL=http://127.0.0.1:8686 \
SONAR_LIDARR_SMOKE_API_KEY="$(sed -n 's:.*<ApiKey>\(.*\)</ApiKey>.*:\1:p' /tmp/sonar-lidarr/config/config.xml)" \
pnpm exec vitest run apps/server-effect/src/acquisition/lidarr.smoke.test.ts
```
