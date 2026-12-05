# Ticket S14-005 — Conformité, e2e et exploitation Subsonic

## Objectif

Couvrir `/rest` dans la suite de conformité, ajouter un e2e navigateur, router `/rest` dans Caddy et documenter la connexion des clients.

## Hors périmètre

- Smoke test avec un client natif réel.

## Dépendances

- S14-003, S14-004

## Critères d'acceptation

1. Conformité : réglages Subsonic (schémas OpenAPI), `ping` en `t`+`s`, `p`, `apiKey`, erreur 40, `getArtists`, `stream` avec `Range`, révocation.
2. `apps/web/e2e/subsonic.spec.ts` : génération dans l'UI puis `ping` JSON `ok` par `page.request`.
3. Caddyfile : `/rest/*` vers le serveur.
4. Runbook : connexion de Symfonium et Feishin, HTTPS requis. `docs/verification.md` : résultats observés.

## Commande de vérification

```bash
SONAR_BASE_URL=http://127.0.0.1:19520 pnpm conformance && SONAR_E2E_BACKEND_PORT=18280 SONAR_E2E_WEB_PORT=13200 pnpm exec playwright test apps/web/e2e/subsonic.spec.ts
```
