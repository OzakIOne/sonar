# S31. État des services externes

Statut : livré par [S31-001](../../tickets/S31-001-etat-des-services.md) et [S31-002](../../tickets/S31-002-regler-les-services.md) ; les routes réservées au propriétaire attendent une revue humaine. Décision : [ADR-0037](../../adr/0037-reglages-des-services-en-base.md).

## Parcours

Dans **Réglages → Bibliothèque → Services externes**, le propriétaire voit si Lidarr et Last.fm sont réglés sur le serveur, et pour Lidarr s'il répond, sa version et le dossier racine où il range les albums. « Vérifier à nouveau » relance la sonde. Il saisit l'adresse, la clé et le dossier racine de Lidarr, et la clé et le secret de Last.fm ; « Retirer » efface ce qu'il a saisi.

## Règles

- Les valeurs viennent des variables d'environnement du serveur ([runbook](../../runbook.md)), sinon de ce que le propriétaire a saisi. L'environnement gagne : `SONAR_LIDARR_URL` réglée fige tout le bloc Lidarr, une variable Last.fm réglée fige le bloc Last.fm (`pinned: true`), et une écriture répond `409 integration_pinned`.
- `PUT /api/v1/settings/integrations/lidarr` (`url`, `apiKey` facultative si une clé est déjà enregistrée, `rootFolder` facultatif) sonde Lidarr avant d'écrire : un échec répond `422 lidarr_unreachable` avec la raison, et rien n'est enregistré.
- `PUT /api/v1/settings/integrations/lastfm` (`apiKey`, `sharedSecret`) enregistre sans sonde. `DELETE` sur ces deux chemins efface les valeurs saisies. Toutes répondent l'état complet, comme `GET`.
- Clés et secrets sont chiffrés en base avec `SONAR_SECRET` ; un changement prend effet à la requête suivante, sans redémarrage.
- `GET /api/v1/settings/integrations`, propriétaire seul : un membre reçoit `403 forbidden`.
- Aucune clé ni aucun secret dans la réponse ; l'adresse Lidarr perd ses identifiants éventuels (`http://user:pass@…`).
- Lidarr : `unconfigured` si `SONAR_LIDARR_URL` ou `SONAR_LIDARR_API_KEY` est vide ; sinon `GET /api/v1/system/status` puis le dossier racine (`SONAR_LIDARR_ROOT_FOLDER`, ou le premier dossier de Lidarr). Un échec répond `200` avec `state: unreachable` et la raison dans `detail`.
- Last.fm : `configured` quand une clé et un secret sont tous deux connus.

## Hors périmètre

- Régler les profils de qualité et de métadonnées de Lidarr : ils restent des variables d'environnement.
- D'autres services (ListenBrainz, scrobblers par plugin) : ils se règlent déjà par compte dans Scrobbling.
