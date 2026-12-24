# Passation Sonar

Point de reprise pour une session humaine ou un agent. Le produit est **utilisable de bout en bout** sur le backend Effect (`apps/server-effect`, unique backend maintenu — [ADR-0025](adr/0025-cloture-arene-backend-effect.md)) ; ce qui manque est listé explicitement.

## Liens

- [Dépôt GitHub](https://github.com/OzakIOne/sonar) et [runs CI](https://github.com/OzakIOne/sonar/actions/workflows/ci.yml).
- [Contrat HTTP](spec/contract/openapi.yaml) et [suite de conformité](../packages/conformance/README.md).
- [Epic des fonctionnalités d'écoute](https://github.com/OzakIOne/sonar/issues/1).
- Produit : `docs/product.md`. Vérification : `docs/verification.md`. Exploitation : `docs/runbook.md`.

## Ce qui est livré et prouvé

| Tranche | État | Preuves |
| --- | --- | --- |
| S1 socle | fait | scan 10k 8,5 s / 0,5 s, API p95 15,8 ms, hardlink, stream Range/HEAD/304/416, transcode |
| S2 client | livré | client statique Sigil, clavier, axe et lecture hors-ligne couverte en production |
| S3 tags/playlists | fait | conformance : alias, parents, précédence, héritage, DSL, hybride, pins, gel |
| S4 acquisition | local fait, providers bloqués | demande explicite, doublon, idempotence, cache éphémère, `503 provider_unavailable` |
| S5 intégrations | fait sauf réseau | scrobble signé (faux serveur), import JSON, export CLI+HTTP, runbook |
| S18 et S19 durcissement | fait | quinze tickets soldés par un correctif tracé, revérifiés le 7 décembre ; `pnpm check` et `pnpm conformance` verts |
| Déploiement | fait | compose `server` + `web` + `caddy` (+ sidecar Tailscale HTTPS), une origine, health/setup/scan/export vérifiés |
| Arène B (Go) | abandonnée | close en faveur de `server-effect` ([ADR-0025](adr/0025-cloture-arene-backend-effect.md)) |

## Décisions en attente (bloquantes)

1. [Favoris P0](spec/features/P0-track-favorites.md). Revue technique, essai de restauration et inventaire des règles `special:downloaded` faits le 7 décembre ([relevé](favorites-upgrade-check.md)). Reste l'approbation de l'exploitant avant le redémarrage qui met la fonctionnalité en service : aucun indicateur ne permet de l'activer séparément.
2. **Providers réels.** Qobuz et Deezer nécessitent des comptes et des clés. Last.fm est testé avec un faux serveur, pas avec un compte réel.

## Angles morts écrits

- Le mode hors-ligne garantit le client précaché et les pistes téléchargées dont les octets sont encore en cache. Il ne rend pas les données de l'API disponibles hors-ligne.
- Retirer un pin supprime toutes les lignes de cette piste dans la playlist.
- 5 onglets mobiles ; le reste via Réglages → Navigation.
- Pas d'importeur inverse pour l'export JSON.
- Pas d'application native / CarPlay (ADR-0011). Le mode clair et la lecture enchaînée / fondu (`S9-002`) sont livrés.

## Reprendre en 5 minutes

```bash
cd ~/dev/sonar
pnpm install
pnpm check                     # quatre couches de lint, typecheck, tests, fmt, contrat
pnpm --filter @sonar/server-effect server   # API sur 8080
pnpm --filter @sonar/web dev               # client sur 3000 (proxy /sonar-api)
pnpm e2e                       # navigateur réel (backend fixtures)
pnpm e2e:pwa                   # build production + SW + reload hors-ligne
pnpm conformance               # auto-héberge un backend Effect jetable et joue les 55 contrôles
```

Pile complète : `docker compose up -d --build` puis http://127.0.0.1:8080.

## Dernière vérification

Voir le [relevé de vérification](verification.md) pour les commandes, les résultats locaux et l'état du dernier run GitHub Actions examiné.
