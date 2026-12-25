# S31. État et réglage des services externes

Statut : livré par [S31-001](../../tickets/S31-001-etat-des-services.md), [S31-002](../../tickets/S31-002-regler-les-services.md) et [S31-003](../../tickets/S31-003-services-et-erreurs-ui.md) ; les routes réservées au propriétaire attendent une revue humaine. Décision : [ADR-0037](../../adr/0037-reglages-des-services-en-base.md).

## Parcours

Dans **Réglages → Services externes** (section dédiée pour le propriétaire, juste après **Scrobble**), le propriétaire consulte et règle sans redémarrer :

- **Lidarr** : état, version, adresse, clé API, dossier racine, profil de qualité et profil de métadonnées (listés depuis la sonde Lidarr).
- **Last.fm** : clé API et secret partagé du serveur (avec raccourci direct depuis **Scrobble → Last.fm** quand le service n'est pas encore configuré).
- **Recherche externe** : activation de Deezer et MusicBrainz, et contact MusicBrainz pour le `User-Agent`.
- **ListenBrainz et recommandations** : adresses API / Labs ListenBrainz et interrupteur « Recommandations en ligne ».
- **Paroles (LRCLIB)** : interrupteur « Recherche de paroles en ligne ».

Dans **Réglages → Scrobble**, la file d'attente affiche la dernière erreur d'envoi (`lastError`, globalement et par service de plugin) et un bouton « Relancer l'envoi » (`POST /api/v1/settings/scrobbling/retry`). Les bandeaux d'erreur de chargement (`LoadError`) expliquent la cause (dont `401` avec bouton « Se connecter » et détails HTTP/réseau) et affichent l'état en cours lors d'une nouvelle tentative.

## Règles

- Les valeurs viennent des variables d'environnement du serveur ([runbook](../../runbook.md)), sinon de ce que le propriétaire a saisi. L'environnement gagne toujours : un bloc fixé par une variable d'environnement répond `409 integration_pinned` sur `PUT` et `DELETE`.
- `PUT /api/v1/settings/integrations/lidarr` (`url`, `apiKey` facultative si déjà enregistrée, `rootFolder`, `qualityProfileId`, `metadataProfileId`) sonde Lidarr avant d'écrire : un échec répond `422 lidarr_unreachable` avec la raison, et rien n'est enregistré.
- `PUT /api/v1/settings/integrations/lastfm` (`apiKey`, `sharedSecret`) chiffre les clés avec `SONAR_SECRET`.
- `PUT /api/v1/settings/integrations/search` (`providers`, `musicbrainzContact`), `PUT /api/v1/settings/integrations/listenbrainz` (`apiUrl`, `labsUrl`, `recommendationsEnabled`) et `PUT /api/v1/settings/integrations/lyrics` (`online`) s'appliquent dès la requête suivante sans redémarrage. Les adresses ListenBrainz sont validées comme des URLs `https` ou `http` local sans identifiants ni paramètres.
- `DELETE` sur chacun de ces chemins efface les valeurs saisies pour revenir aux valeurs par défaut du serveur. Toutes répondent l'état complet `IntegrationsStatus`, comme `GET`.
- `GET /api/v1/settings/integrations` et ses routes d'écriture sont réservés au propriétaire (`403 forbidden` pour un membre).
- `POST /api/v1/settings/scrobbling/retry` (session + CSRF) réinitialise le délai de nouvelle tentative des écoutes en attente du compte courant et lance immédiatement une passe d'envoi.
- Aucune clé ni aucun secret dans les réponses ; l'adresse Lidarr perd ses identifiants éventuels (`http://user:pass@…`).
