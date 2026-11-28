# Passation — état de sonar au 2026-11-27

Point de reprise pour une session humaine ou un agent. Le produit est **utilisable de bout en bout** sur backend A ; ce qui manque est listé explicitement.

## Liens

- Dépôt : https://github.com/OzakIOne/sonar (public — nécessaire pour des Actions gratuites ; repassable en privé quand le billing GitHub est réglé).
- CI : 4 jobs (`check`, `conformance`, `e2e`, `docker`) — dernier run vert.
- Contrat gelé : `docs/spec/contract/openapi.yaml` (58 chemins, 76 opérations, 110 schémas).
- Juge : `packages/conformance` — 27 contrôles.
- Produit : `docs/product.md`. Vérification : `docs/verification.md`. Exploitation : `docs/runbook.md`.

## Ce qui est livré et prouvé

| Tranche | État | Preuves |
| --- | --- | --- |
| S1 socle | fait | scan 10k 8,5 s / 0,5 s, API p95 15,8 ms, hardlink, stream Range/HEAD/304/416, transcode |
| S2 client | fait (variante A, ADR-0012) | console 3 colonnes, panneau règle, clavier, 21 e2e + axe + PWA production, PWA précachée vérifiée hors-ligne en production |
| S3 tags/playlists | fait | conformance : alias, parents, précédence, héritage, DSL, hybride, pins, gel |
| S4 acquisition | local fait, providers bloqués | demande explicite, doublon, idempotence, cache éphémère, `503 provider_unavailable` |
| S5 intégrations | fait sauf réseau | scrobble signé (faux serveur), import JSON, export CLI+HTTP, runbook |
| Déploiement | fait | compose `server` + `web` + `caddy`, une origine, health/setup/scan/export vérifiés |
| Arène B | lancée le 2026-11-28 | fork `OzakIOne/navidrome`, branche `sonar-arena-b`, timebox jusqu'au 2027-01-09 |

## Décisions en attente (bloquantes)

1. **Arena backend B** : lancer ou non les six semaines de fork Navidrome + conformité. Sans ça, le gagnant de l'arène ne peut pas être désigné.
2. **Providers réels** : comptes/clés Qobuz et/ou Deezer, export Takeout YouTube Music. Sans ça : S4-004 et l'import réseau restent des interfaces honnêtes.
3. **Last.fm réel** : clés dans le coffre Bitwarden (verrouillé pendant la session). La livraison est testée contre un faux serveur.
4. **Repo public/privé** : public aujourd'hui pour la CI ; privé possible si le billing Actions est réglé.

## Angles morts écrits

- Navigation hors-ligne des pages jamais visitées (seuls le shell et les assets précachés/bundlés sont garantis).
- Retirer un pin supprime toutes les lignes de cette piste dans la playlist.
- 5 onglets mobiles ; le reste via Réglages → Navigation.
- Pas d'importeur inverse pour l'export JSON.
- Pas de gapless, pas de mode clair, pas de natif/CarPlay (ADR-0011).

## Reprendre en 5 minutes

```bash
cd ~/dev/sonar
pnpm install
pnpm check                     # lint, typecheck, tests, fmt, contrat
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

- `pnpm check` : OK.
- Conformance : 30/30.
- e2e : 18/18 + PWA 1/1.
- Docker compose : health/login/openapi 200, setup/scan/export 200.
- CI : 4/4 verts.
