# Ticket S14-002 — Mot de passe Subsonic et authentification `/rest`

Statut : fait. Prouvé par [`subsonic-auth.test.ts`](../../apps/server-effect/src/http/subsonic-auth.test.ts) ; migration `9_subsonic_credentials` validée le 6 décembre 2026.

## Objectif

Stocker, générer, révoquer et vérifier le mot de passe Subsonic ; servir `/api/v1/settings/subsonic` ; authentifier `/rest` et servir `ping`, `getLicense` et `getOpenSubsonicExtensions` en XML et JSON.

## Hors périmètre

- Méthodes `/rest` de bibliothèque, de flux et d'annotation (S14-003).

## Dépendances

- S14-001

## Critères d'acceptation

1. Migration `9_subsonic_credentials` idempotente ; table ajoutée à `schema.sql`.
2. Chiffrement AES-256-GCM (clé dérivée de `SONAR_SECRET`) et index HMAC de la clé d'API, en repository dédié.
3. `GET` ne renvoie jamais la valeur ; `PUT` la renvoie une fois ; `DELETE` idempotent ; CSRF exigé.
4. Tests HTTP : génération, régénération (l'ancien refusé), révocation, absence de fuite dans `GET`.
5. Authentification `apiKey`, `t`+`s`, `p` (clair, `enc:`, mot de passe de connexion), codes 10, 40, 43, 44, limite après 10 échecs, `jsonp` refusé, `POST` form.
6. `p`, `t`, `s`, `apiKey` masqués dans les spans HTTP.

## Commande de vérification

```bash
pnpm exec vitest run apps/server-effect/src/http/subsonic-settings.test.ts apps/server-effect/src/http/subsonic-auth.test.ts
```
