# Ticket S14-001 — Contrat de la surface Subsonic

Statut : fait. Revue humaine de l'ADR-0018 validée le 6 décembre 2026 ([#3](https://github.com/OzakIOne/sonar/issues/3)).

## Objectif

Décider et documenter la surface Subsonic : ADR-0018, spec B7, contrat `/rest`, routes `/api/v1/settings/subsonic` dans `openapi.yaml` et client API régénéré.

## Hors périmètre

- Code serveur et client web.

## Dépendances

- [ADR-0009](../adr/0009-auth.md), [ADR-0014](../adr/0014-track-favorites.md)

## Critères d'acceptation

1. `docs/adr/0018-subsonic-api.md` (statut proposé), `docs/spec/features/B7-subsonic-api.md`, `docs/spec/contract/subsonic.md`.
2. `openapi.yaml` : section `Subsonic` avec `getSubsonicSettings`, `rotateSubsonicPassword`, `revokeSubsonicPassword` et les schémas `SubsonicSettings`, `SubsonicPassword`.
3. `scripts/check-contract.rb` attend `/api/v1/settings/subsonic` ; `packages/api-client` régénéré et exposé (`api.subsonic`).
4. Glossaire : mot de passe Subsonic, surface Subsonic.

## Commande de vérification

```bash
ruby scripts/check-contract.rb && pnpm typecheck
```
