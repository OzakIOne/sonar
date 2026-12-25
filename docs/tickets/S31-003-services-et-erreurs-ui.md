# S31-003. Améliorer l'UI services, erreurs/retry et réglages serveur

Statut : en cours (prêt pour revue humaine sur les routes propriétaire). Règles : [S31](../spec/features/S31-etat-des-services.md) ; décision : [ADR-0037](../adr/0037-reglages-des-services-en-base.md).

## Objectif

Rendre les erreurs de chargement explicites (`401` avec action « Se connecter », détails HTTP/réseau et feedback sur « Réessayer »), exposer la dernière erreur de scrobble avec relance immédiate, promouvoir **Services externes** en section dédiée et permettre de régler depuis l'interface les services encore limités à l'environnement (profils Lidarr, recherche externe, ListenBrainz/recommandations et paroles LRCLIB).

## Lots

- **A. Contrat** : `lastError` sur `ScrobblingStatus` et `Scrobbler` ; `POST /api/v1/settings/scrobbling/retry` ; profils Lidarr (`qualityProfileId`, `metadataProfileId`, `qualityProfiles`, `metadataProfiles`, `profilesPinned`) et sections `search`, `listenbrainz`, `lyrics` dans `IntegrationsStatus` avec routes `PUT`/`DELETE` ; `@sonar/api-client` régénéré.
- **B. Serveur** : détection des variables d'environnement figées (`pinnedIntegrations`), lecture à la requête dans la recherche distante, les recommandations et les paroles, sondage des profils Lidarr, `lastError` sur la file d'attente de scrobble et relance immédiate.
- **C. Web** : `LoadError` enrichi (`401`, `403`, détails HTTP/réseau, état de chargement au retry), extraction de `settings-scrobbling.ts`, lien direct vers la config Last.fm serveur, promotion de **Services externes** avec formulaires complets.

## Critères d'acceptation

- Une erreur `401` dans Réglages affiche un message explicite et un lien « Se connecter » ; une erreur `5xx` affiche le statut et le détail.
- Les réglages Lidarr (profils), recherche externe, ListenBrainz et paroles s'appliquent sans redémarrage et répondent `409` quand fixés par l'environnement.
- La file de scrobble affiche la dernière erreur d'envoi et `POST /api/v1/settings/scrobbling/retry` relance immédiatement les écoutes en attente.

## Vérification

```sh
pnpm check
pnpm conformance
```
