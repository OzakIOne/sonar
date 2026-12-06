# Passation Sonar

Point de reprise pour une session humaine ou un agent. Le produit est **utilisable de bout en bout** sur backend A ; ce qui manque est listé explicitement.

## Liens

- [Dépôt GitHub](https://github.com/OzakIOne/sonar) et [runs CI](https://github.com/OzakIOne/sonar/actions/workflows/ci.yml).
- [Contrat HTTP](spec/contract/openapi.yaml) et [suite de conformité](../packages/conformance/README.md).
- [Epic des fonctionnalités d'écoute](https://github.com/OzakIOne/sonar/issues/1).
- Produit : `docs/product.md`. Vérification : `docs/verification.md`. Exploitation : `docs/runbook.md`.

## Ce qui est livré et prouvé

| Tranche | État | Preuves |
| --- | --- | --- |
| S1 socle | fait | scan 10k 8,5 s / 0,5 s, API p95 15,8 ms, hardlink, stream Range/HEAD/304/416, transcode |
| S2 client | livré | client statique Effect UI, clavier, axe et lecture hors-ligne couverte en production |
| S3 tags/playlists | fait | conformance : alias, parents, précédence, héritage, DSL, hybride, pins, gel |
| S4 acquisition | local fait, providers bloqués | demande explicite, doublon, idempotence, cache éphémère, `503 provider_unavailable` |
| S5 intégrations | fait sauf réseau | scrobble signé (faux serveur), import JSON, export CLI+HTTP, runbook |
| Déploiement | fait | compose `server` + `web` + `caddy`, une origine, health/setup/scan/export vérifiés |
| Arène B | en préparation | aucune conformité Go vérifiée |

## Décisions en attente (bloquantes)

1. [Favoris P0](spec/features/P0-track-favorites.md). Avant activation, faire relire le contrat et la migration, tester la restauration d'une sauvegarde et inventorier les règles qui utilisent `special:downloaded`.
2. **Backend Go.** Porter le contrat et faire passer la même suite de conformité avant de comparer les backends.
3. **Providers réels.** Qobuz et Deezer nécessitent des comptes et des clés. Last.fm est testé avec un faux serveur, pas avec un compte réel.

## Angles morts écrits

- Le mode hors-ligne garantit le client précaché et les pistes téléchargées dont les octets sont encore en cache. Il ne rend pas les données de l'API disponibles hors-ligne.
- Retirer un pin supprime toutes les lignes de cette piste dans la playlist.
- 5 onglets mobiles ; le reste via Réglages → Navigation.
- Pas d'importeur inverse pour l'export JSON.
- Pas de gapless, pas de mode clair, pas de natif/CarPlay (ADR-0011).

## Reprendre en 5 minutes

```bash
cd ~/dev/sonar
pnpm install
pnpm check                     # quatre couches de lint, typecheck, tests, fmt, contrat
pnpm --filter @sonar/server-effect server   # API sur 8080
pnpm --filter @sonar/web dev               # client sur 3000 (proxy /sonar-api)
pnpm e2e                       # navigateur réel (backend fixtures)
pnpm e2e:pwa                   # build production + SW + reload hors-ligne
```

Conformance : voir `docs/verification.md` (serveur à démarrer avec les fixtures, puis `SONAR_BASE_URL=... pnpm conformance`).

Pile complète : `docker compose up -d --build` puis http://127.0.0.1:8080.

## Si tu reprends l'arène B

1. Créer le fork (ou une branche miroir) à partir de Navidrome v0.64.2.
2. Porter la couche REST `/api/v1` conforme au contrat, puis le schéma tags et la DSL.
3. Faire passer **la même** conformance (aucun test spécifique B).
4. Mesurer avec les mêmes fixtures et la même machine, timebox 6 semaines, critères `docs/spec/arena.md`.
5. Désigner le gagnant et archiver l'autre backend.

## Dernière vérification

Voir le [relevé de vérification](verification.md) pour les commandes, les résultats locaux et l'état du dernier run GitHub Actions examiné.
