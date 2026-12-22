# S25-001. Calculer les recommandations ListenBrainz côté serveur

Statut : fait le 21 décembre 2026. Décision : [ADR-0032](../adr/0032-recommandations-listenbrainz.md). Règles : [P11](../spec/features/P11-recommendations.md).

Preuves : [`recommendations.test.ts`](../../apps/server-effect/src/http/recommendations.test.ts) couvre l'ordre des sources, la correspondance par identifiant puis par identité MusicBrainz, les exclusions, le plafond, les états vides, la source en panne sautée, le `503` quand tout échoue et l'isolation entre comptes ; [`scrobble-delivery.test.ts`](../../apps/server-effect/src/http/scrobble-delivery.test.ts) vérifie les identifiants et le `User-Agent` du dépôt d'écoute ; [`migrate.test.ts`](../../apps/server-effect/src/db/migrate.test.ts) applique et annule `19_listenbrainz_username` ; `pnpm conformance` passe `recommendations: private response and no signal` (60/60).

Dépend du [contrat approuvé](../spec/contract/openapi.yaml).

## Objectif

Rendre `GET /api/v1/recommendations?limit=` : une sélection de pistes possédées du compte connecté, classée par le filtrage collaboratif ListenBrainz puis par les similarités ListenBrainz Labs, sans jamais exposer de piste non possédée ni de donnée d'un autre compte.

## Critères d'acceptation

- Route `GET /api/v1/recommendations` protégée par session, `limit` entier `1..50` (défaut `30`), `422 invalid_limit` sinon, réponse `private, no-store`.
- Source `collaborative_filtering` : nom de compte obtenu par `/1/validate-token`, conservé dans `user_settings.listenbrainz_username` par la migration `19_listenbrainz_username` ; `204` de ListenBrainz traité comme source vide.
- Source `similar_recording` : au plus 3 amorces, prises parmi les pistes les plus écoutées du compte portant un `tracks.mbid`, fonctionnelle sans compte lié.
- Correspondance par `tracks.mbid` puis par identité normalisée (`lower(trim())` du titre et d'un nom d'artiste), identité d'une candidate de filtrage collaboratif résolue par MusicBrainz (`/ws/2/recording/{mbid}`, au plus 3 par requête, cache mémoire 24 h) sous un limiteur partagé d'une requête par seconde.
- Exclusions : `missing = 1`, écoutes du compte des 28 derniers jours, doublons ; plafond `limit` ; ordre documenté et stable à sources identiques.
- Une source en panne est sautée ; `503 provider_unavailable` seulement si toutes les sources sollicitées échouent.
- Les écoutes déposées à ListenBrainz portent `recording_mbid`, `release_mbid`, `artist_mbids` quand ils sont connus, et un `User-Agent` `Sonar/<version> ( <contact> )`.

## Hors périmètre

Acquisition, import de playlists ListenBrainz, feedback de recommandation, cache persistant, job planifié, remplissage des MBID par le scanner, interface web (voir [S25-002](S25-002-recommandations-web.md)).

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```
