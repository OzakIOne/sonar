# Arène B — fork Navidrome, timebox ouvert puis clos

Statut : **close par [ADR-0025](../adr/0025-cloture-arene-backend-effect.md)** (2026-12-06) — le fork Navidrome en Go est abandonné et supprimé, `apps/server-effect` reste l'unique backend maintenu. Ce document conserve le règlement, les jalons et les conditions de mesure de B.

## Décision

Le user a donné le feu vert le 2026-11-28 : l'arène B a été lancée le même jour, puis close le 2026-12-06 sans désignation d'un gagnant mesuré.

- Fork : https://github.com/OzakIOne/navidrome
- Branche : `sonar-arena-b` (part de Navidrome `v0.64.2`, commit `bc0c73f`)
- Plan versionné dans le fork : `SONAR-ARENA.md`
- Deadline prévue : **2027-01-09** (six semaines). L'arène s'est arrêtée avant l'échéance, le 2026-12-06 ([ADR-0025](../adr/0025-cloture-arene-backend-effect.md)).

## Règlement

- Même machine, mêmes fixtures, **même suite de conformance** que A (`packages/conformance`, 30 contrôles). Aucun test spécifique à B.
- Aucun changement de contrat sans mise à jour simultanée du contrat sonar et de la conformance.
- Les endpoints Subsonic existants ne sont pas exposés aux clients sonar : uniquement `/api/v1/*`.

## Jalons (six semaines)

1. **S1 — REST skeleton** : `/health`, `/version`, `/openapi.json`, auth cookie + CSRF. Conformance auth/contrat.
2. **S2 — bibliothèque** : scan Navidrome réutilisé, artists/albums/tracks/search, schéma tags additif, stats. Conformance library.
3. **S3 — tags** : facettes, alias, parents, assertions avec provenance, précédence piste > album > artiste. Conformance tags.
4. **S4 — DSL + vues** : parseur et SQL, vues sauvegardées. Conformance query.
5. **S5 — playlists** : manuel/auto/hybride, pins/exclusions, résolution, gel. Conformance playlists.
6. **S6 — stream/acquisition/scrobble/import/export + Docker**, puis conformance complète et mesures (scan, p95 API, premier octet).

## Mesures comparables

Les mêmes que A, sur la même machine et les mêmes fixtures :
- scan à froid/chaud de 10 000 pistes ;
- p95 API sur le jeu de requêtes de la conformance ;
- premier octet du stream (p50/p95) ;
- RAM au repos ;
- taille de la base ;
- nombre de lignes de code spécifiques au fork (mesure de l'effort).

## Critères de sélection

Priorité : **conformité** (éliminatoire), puis performances, effort/maintenabilité, écosystème. Détail dans `docs/spec/arena.md` (ADR-0010).
