# Ticket S14-005 — Conformité, e2e et exploitation Subsonic

Statut : fait. Le 5 décembre 2026, une suite a ajouté la preuve avec deux bibliothèques clientes Subsonic réelles. py-opensonic 11.0.0 passe 317 contrôles sur 317 et go-subsonic, la bibliothèque de Supersonic, 360 sur 360. Le détail est dans [la vérification](../verification.md#clients-subsonic-réels). Les applications natives (Symfonium, Feishin) restent à essayer à la main.

## Objectif

Couvrir `/rest` dans la suite de conformité, ajouter un e2e navigateur, router `/rest` dans Caddy et documenter la connexion des clients.

## Hors périmètre

- Smoke test avec une application native réelle (Symfonium, Feishin) : il faut une personne et un appareil.

## Dépendances

- S14-003, S14-004

## Critères d'acceptation

1. Conformité : réglages Subsonic (schémas OpenAPI), `ping` en `t`+`s`, `p`, `apiKey`, erreur 40, `getArtists`, `stream` avec `Range`, révocation.
2. `apps/web/e2e/subsonic.spec.ts` : génération dans l'UI puis `ping` JSON `ok` par `page.request`.
3. Caddyfile : `/rest/*` vers le serveur.
4. Runbook : connexion de Symfonium et Feishin, HTTPS requis. `docs/verification.md` : résultats observés.
5. Suite (clients réels) : [`scripts/subsonic-client-smoke.sh`](../../scripts/subsonic-client-smoke.sh) pilote `/rest` avec py-opensonic et go-subsonic, dans chaque mode d'authentification, en XML et en JSON, et vérifie l'isolation d'un membre. Tout écart signalé par un client devient un correctif serveur couvert par un test Vitest. Les deux bibliothèques sont des outils de vérification lancés par `uvx` et `nix shell`, pas des dépendances du dépôt.

## Commande de vérification

```bash
SONAR_BASE_URL=http://127.0.0.1:19520 pnpm conformance && SONAR_E2E_BACKEND_PORT=18280 SONAR_E2E_WEB_PORT=13200 pnpm exec playwright test apps/web/e2e/subsonic.spec.ts
```

Suite clients réels, contre un backend jetable neuf :

```bash
SONAR_BASE_URL=http://127.0.0.1:19922 scripts/subsonic-client-smoke.sh
```
