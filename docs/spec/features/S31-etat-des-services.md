# S31. État des services externes

Statut : livré par [S31-001](../../tickets/S31-001-etat-des-services.md) ; la route réservée au propriétaire attend une revue humaine.

## Parcours

Dans **Réglages → Bibliothèque → Services externes**, le propriétaire voit si Lidarr et Last.fm sont réglés sur le serveur, et pour Lidarr s'il répond, sa version et le dossier racine où il range les albums. « Vérifier à nouveau » relance la sonde.

## Règles

- Lecture seule. Les valeurs viennent des variables d'environnement du serveur ([runbook](../../runbook.md)) ; les saisir dans l'interface demanderait de stocker la clé Lidarr en base, et donc un ADR.
- `GET /api/v1/settings/integrations`, propriétaire seul : un membre reçoit `403 forbidden`.
- Aucune clé ni aucun secret dans la réponse ; l'adresse Lidarr perd ses identifiants éventuels (`http://user:pass@…`).
- Lidarr : `unconfigured` si `SONAR_LIDARR_URL` ou `SONAR_LIDARR_API_KEY` est vide ; sinon `GET /api/v1/system/status` puis le dossier racine (`SONAR_LIDARR_ROOT_FOLDER`, ou le premier dossier de Lidarr). Un échec répond `200` avec `state: unreachable` et la raison dans `detail`.
- Last.fm : `configured` quand `LASTFM_API_KEY` et `LASTFM_SHARED_SECRET` sont tous deux réglés.

## Hors périmètre

- Modifier l'URL ou la clé depuis l'interface.
- D'autres services (ListenBrainz, scrobblers par plugin) : ils se règlent déjà par compte dans Scrobbling.
