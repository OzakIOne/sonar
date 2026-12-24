# S31-001. Page d'état des services externes

Statut : fait. Vérifié par `pnpm check` ; revue sécurité indépendante faite le 25 décembre 2026 (avec [S31-002](S31-002-regler-les-services.md) : refus des redirections Lidarr, `normalizePeerUrl`, corps borné, signal d'annulation ; validation humaine finale par le propriétaire). Règles : [S31](../spec/features/S31-etat-des-services.md).

## Objectif

Montrer au propriétaire, sans rien modifier, si Lidarr et Last.fm sont réglés et si Lidarr répond.

## Lots

- **A. Contrat** : `GET /api/v1/settings/integrations`, schémas `IntegrationsStatus`, `LidarrStatus`, `LastfmStatus` ; `@sonar/api-client` régénéré.
- **B. Serveur** : sonde Lidarr (`system/status`, dossier racine) qui ne fait jamais échouer la route ; garde propriétaire.
- **C. Web** : panneau « Services externes » dans Réglages → Bibliothèque, propriétaire seul, avec « Vérifier à nouveau ».

## Critères d'acceptation

- La réponse ne contient jamais la clé Lidarr.
- Un membre reçoit `403`.
- Lidarr arrêté : `200` avec `state: unreachable`.
- Lidarr non réglé : `state: unconfigured` et le panneau nomme les variables à renseigner.

## Vérification

```sh
pnpm check
```
