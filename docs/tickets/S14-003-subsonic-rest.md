# Ticket S14-003 — Surface `/rest` Subsonic

Statut : fait. Prouvé par [`subsonic-library.test.ts`](../../apps/server-effect/src/http/subsonic-library.test.ts) et `scripts/subsonic-client-smoke.sh`.

## Objectif

Servir les méthodes Subsonic de bibliothèque, de flux, de pochettes, de paroles, de favoris, d'écoutes et de playlists du contrat.

## Hors périmètre

- Méthodes listées non prises en charge.

## Dépendances

- S14-002

## Critères d'acceptation

1. `/rest/<méthode>` et `/rest/<méthode>.view`, `GET` et `POST` form.
2. Codes 10, 50, 70 et 0 selon le contrat.
3. Enveloppe JSON validée par Schema, racine XML `subsonic-response status="ok" version="1.16.1"`.
4. `stream` : `Range` → 206, transcodage AAC et Opus ; `getCoverArt` avec `size`.
5. Isolement : favoris et playlists d'un membre invisibles d'un autre compte.

## Commande de vérification

```bash
pnpm exec vitest run apps/server-effect/src/http/subsonic-library.test.ts
```
