# S32. Jetons d'API personnels et guide

Statut : spécifié le 24 décembre 2026. Décision : [ADR-0036](../../adr/0036-jetons-api-personnels.md). Ticket : [S32-001](../../tickets/S32-001-jetons-api.md). Guide : [docs/api.md](../../api.md).

## Parcours

Dans **Réglages → Compte → Jetons d'API**, je crée « Sauvegarde du NAS », en lecture, pour 90 jours. Je copie la valeur, affichée une seule fois. Mon script lit mes playlists. Plus tard, je vois sa dernière utilisation et je le révoque.

## Gestion

| Opération | Réponse |
| --- | --- |
| `GET /api/v1/settings/api-tokens` | `200`, les jetons du compte, sans leur valeur |
| `POST /api/v1/settings/api-tokens` | `201 {apiToken, token}`, `Cache-Control: no-store` |
| `DELETE /api/v1/settings/api-tokens/{tokenId}` | `204` |

- Session obligatoire, CSRF pour les écritures. Un jeton ne gère pas les jetons.
- Corps : `name` de 1 à 80 caractères, `scope` `read` ou `write`, `expiresInDays` de 1 à 365 ou `null` (sans fin). Sinon `422 invalid_body`.
- 50 jetons au plus par compte : `409 api_token_limit`.
- Le jeton d'un autre compte répond `404 api_token_not_found`.

## Usage

- Une route ouverte accepte `Authorization: Bearer sonar_pat_…`. Le contrat dit laquelle et avec quelle portée.
- Jeton inconnu, expiré ou révoqué : `401 invalid_api_token`, même si un cookie valide l'accompagne.
- Jeton `read` sur une écriture : `403 insufficient_scope`.
- Action réservée au propriétaire avec le jeton d'un membre : `403 forbidden`.
- Route réservée à la session : `401`, comme sans identification.
- La dernière utilisation est notée à la minute.

## Page de documentation

`GET /api/docs` montre chaque opération, son accès, ses paramètres, son corps, ses réponses et les schémas. Elle est publique, sans script, et suit le contrat servi.

## Hors périmètre

OAuth, webhooks, quotas par jeton, portées par ressource, jeton pour le compte d'un autre.
