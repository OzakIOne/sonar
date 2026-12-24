# S32. Jetons d'API personnels et guide

Statut : spécifié le 24 décembre 2026. Décision : [ADR-0036](../../adr/0036-jetons-api-personnels.md). Ticket : [S32-001](../../tickets/S32-001-jetons-api.md). Guide : [docs/api.md](../../api.md). Mot de passe, réseaux, filiation, alertes et journal : [S33](S33-securite-des-jetons.md).

## Parcours

Dans **Réglages → Compte → Jetons d'API**, je crée « Sauvegarde du NAS », en lecture, pour 90 jours. Je copie la valeur, affichée une seule fois. Mon script lit mes playlists. Plus tard, je vois sa dernière utilisation et je le révoque.

## Gestion

| Opération | Réponse |
| --- | --- |
| `GET /api/v1/settings/api-tokens` | `200`, les jetons du compte, sans leur valeur |
| `POST /api/v1/settings/api-tokens` | `201 {apiToken, token}`, `Cache-Control: no-store` |
| `DELETE /api/v1/settings/api-tokens/{tokenId}` | `204` |

- Session, avec CSRF pour les écritures, ou jeton `full`.
- Corps : `name` de 1 à 80 caractères, `scope` `read`, `write` ou `full`, `expiresInDays` de 1 à 365 ou `null` (sans fin). Sinon `422 invalid_body`.
- 50 jetons au plus par compte : `409 api_token_limit`.
- Le jeton d'un autre compte répond `404 api_token_not_found`.

## Usage

- Chaque route accepte `Authorization: Bearer sonar_pat_…`, sauf les routes publiques, celles des serveurs reliés et `POST /auth/logout`. Le contrat dit quelle portée elle demande.
- `full` comprend `write`, qui comprend `read`.
- `SONAR_API_TOKEN` ouvre les mêmes routes au nom du propriétaire. Avant la création du compte : `401`, sauf pour le scan, les dossiers et les réglages de fédération.
- Avec un jeton, `GET /auth/me` répond `csrfToken: null`.
- Jeton inconnu, expiré ou révoqué : `401 invalid_api_token`, même si un cookie valide l'accompagne.
- Portée trop faible : `403 insufficient_scope`.
- Action réservée au propriétaire avec le jeton d'un membre : `403 forbidden`.
- Changer le mot de passe avec un jeton demande le mot de passe actuel et révoque ce jeton aussi.
- Un jeton révoqué ou expiré coupe les lecteurs qu'il a enregistrés ; un flux d'événements ouvert se ferme en 25 secondes au plus après une expiration.
- La dernière utilisation est notée à la minute.

## Page de documentation

`GET /api/docs` montre chaque opération, son accès, ses paramètres, son corps, ses réponses et les schémas. Elle est publique, sans script, et suit le contrat servi.

## Hors périmètre

OAuth, webhooks, quotas par jeton, portées par ressource, jeton pour le compte d'un autre.
