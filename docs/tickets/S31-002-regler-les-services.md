# S31-002. Régler Lidarr et Last.fm depuis l'interface

Statut : fait. Revue sécurité indépendante faite le 25 décembre 2026 (refus redirections Lidarr, validation URL via `normalizePeerUrl`, suppression du double sondage, rejet champs excédentaires ; validation humaine finale par le propriétaire). Règles : [S31](../spec/features/S31-etat-des-services.md) ; décision : [ADR-0037](../adr/0037-reglages-des-services-en-base.md).

## Objectif

Laisser le propriétaire brancher Lidarr et Last.fm sans éditer l'environnement ni redémarrer, sans jamais écraser une valeur fixée par l'environnement.

## Lots

- **A. Contrat** : `pinned` dans `LidarrStatus` et `LastfmStatus` ; `PUT` et `DELETE` sur `/api/v1/settings/integrations/lidarr` et `/api/v1/settings/integrations/lastfm` ; `@sonar/api-client` régénéré.
- **B. Serveur** : valeurs chiffrées dans `server_settings`, fusion avec l'environnement à chaque requête (acquisition, suivi d'artistes, connexion et envoi Last.fm), sonde Lidarr avant écriture.
- **C. Web** : formulaires dans le panneau « Services externes », champs figés avec « fixé par l'environnement ».

## Critères d'acceptation

- Ni la base ni une réponse ne contiennent une clé en clair.
- Un membre reçoit `403` ; un bloc fixé par l'environnement répond `409`.
- Une adresse Lidarr injoignable répond `422` et n'écrit rien.
- Lidarr saisi dans l'interface sert à la recherche sans redémarrage ; « Retirer » le débranche.

## Vérification

```sh
pnpm check
```
