# Arène — protocole et mesures

Statut : **clos par [ADR-0025](../adr/0025-cloture-arene-backend-effect.md)** (2026-12-06) — `apps/server-effect` retenu comme unique backend maintenu ; le fork Navidrome en Go est abandonné. Ce document conserve le protocole et les mesures du backend Effect.

## Prérequis

- Contrat gelé (commit du contrat cité dans le rapport).
- Conformité verte sur les deux backends : un backend qui échoue à la conformité est disqualifié, quel que soit son score.
- Même machine, mêmes fixtures, mêmes variables d'environnement, même version de ffmpeg.

## Environnement de mesure

| Élément | Valeur |
| --- | --- |
| Machine | MacBook Pro 14" M2 Pro, 16 Go, APFS, batterie sur secteur |
| Dataset petit | 12 fixtures de conformité |
| Dataset moyen | 10 000 pistes synthétiques générées, 800 albums, 300 artistes |
| Dataset grand | 50 000 pistes synthétiques (facultatif, pour la mémoire et le scan) |
| Réseau | localhost, puis Tailscale depuis le téléphone |
| Durée | 3 runs, médiane retenue, écart-type publié |

## Métriques

| Métrique | Méthode | Poids |
| --- | --- | --- |
| Conformité | `pnpm conformance` sur la matrice S1 | éliminatoire |
| Premier octet audio (p50/p95) | 50 requêtes `Range: bytes=0-65535` sur 20 pistes | 8 % |
| Débit stream | 10 lectures complètes d'une piste FLAC, Mo/s | 4 % |
| Latence API | p95 de `GET /tracks?limit=50` et `/search?q=` sur 10k | 8 % |
| RAM au repos et en pic | RSS après 5 min, puis pendant un scan | 6 % |
| Scan 10k à froid / à chaud | `/usr/bin/time`, job `scan` complet | 6 % |
| Taille DB et cache | du data dir après scan | 3 % |
| Démarrage à froid | temps jusqu'à `/health` 200 | 3 % |
| Vitesse de développement | tickets S3 terminés par semaine, revue comprise | 25 % |
| Qualité du code | revue indépendante : dette, duplication, couverture, lisibilité | 15 % |
| Écosystème / maintenabilité | upgrades, dépendances, doc, facilité d'ajout d'un endpoint | 22 % |

Le total pondéré est calculé sur 100. Les poids sont ceux de l'ADR-0010 ; toute modification est un nouvel ADR.

## Commandes

```bash
pnpm arena:fixtures --tracks 10000
pnpm arena:bench --backend http://127.0.0.1:8080 --out docs/spec/arena-data/
pnpm conformance --backend http://127.0.0.1:8080
```

Les commandes n'existent pas encore : elles sont livrées par S1-010 et deviennent la référence. Aucune mesure manuelle non scriptée n'entre dans le rapport.

## Critères qualitatifs (revue humaine)

- Un endpoint du contrat ajouté en moins d'une heure (mesuré sur 1 feature témoin, la même pour les deux backends).
- Modification d'un comportement de tags sans casser la conformité.
- Compréhension du code par un agent qui ne l'a pas écrit (test : implémenter un endpoint en lecture seule sans aide).
- Aucune duplication de logique entre HTTP et service.

## Décision

À l'issue des 6 semaines :

1. Rapport `docs/spec/arena.md` rempli, mesures et commandes incluses.
2. Revue humaine : lecture du rapport, vérification d'un échantillon de mesures.
3. Décision écrite dans un ADR : gagnant, score, écarts, risque principal du gagnant.
4. Backend perdant : branche archivée, tag `arena/loser`, plus de CI, README d'archive.
5. Le contrat, la conformité et le client ne changent pas.

## Résultats — backend A (Effect)

Machine : MacBook Pro 14" M2 Pro, 16 Go, APFS, serveur local, Node 24.11, ffmpeg 7.x.
Dataset : 10 000 pistes WAV générées (`pnpm arena:library`), 1 000 albums, 40 artistes, base neuve.
Rapport brut : [arena-data/backend-a.json](arena-data/backend-a.json).

### Après S1-011 (lecture des métadonnées en process, caches, transaction)

| Métrique | Cible | Mesuré | Verdict |
| --- | --- | --- | --- |
| Conformité S1 | éliminatoire | 18/18 | passe |
| Premier octet audio p95 | < 300 ms | 3,3 ms | passe |
| Latence API p95 (10k) | < 50 ms | 15,8 ms | passe |
| Scan à froid 10 000 | < 60 s | **8,5 s** | passe (7× sous la cible) |
| Scan à chaud 10 000 | < 10 s | 0,51 s | passe |
| RAM au repos | < 200 Mo | 192,6 Mo | passe |
| RAM après scan | informatif | 364,8 Mo | pic non libéré, à surveiller |
| Taille base (10k) | — | 13,5 Mo | — |
| Débit stream | — | 2,77 Mo/s | non concluant : fichiers WAV de 1,7 Ko, dominé par l'overhead HTTP |

Phases du scan à froid (job `result.timings`) : walk 70 ms, plan 188 ms, **probe 2 322 ms**, **persist 5 735 ms**, missing 0 ms — total 8 316 ms mesurés dans la fibre, 8 532 ms vus par le client.

### Avant S1-011 (mesure initiale, même machine et même dataset)

| Métrique | Avant | Après | Gain |
| --- | --- | --- | --- |
| Scan froid 10k | 146,7 s | 8,5 s | **×17** |
| Scan chaud 10k | 0,51 s | 0,51 s | inchangé |
| RAM au repos | non mesurée | 192,6 Mo | mesurée |
| RAM après scan | 246 Mo | 365 Mo | pic plus haut (metadata en mémoire), repos sous la cible |

### Constats

1. **Le coût dominant était extérieur à SQLite** : un `ffprobe` par fichier (spawn de processus) et une tentative d'extraction de pochette ffmpeg par album. Remplacés par `music-metadata` en process et par l'écriture directe des pochettes embarquées. Probe : 10k fichiers en 2,3 s au lieu de ~70 s.
2. **Le persist est maintenant le premier poste** (5,7 s) : requêtes par piste et triggers FTS. Une nouvelle passe pourra gagner encore, mais la cible est atteinte avec 7× de marge.
3. **Le scan à chaud reste excellent** (0,3 s mesurés côté job, 0,5 s côté client).
4. **La RAM au repos est sous la cible** (192,6 Mo) ; le pic post-scan à 365 Mo n'est pas libéré immédiatement. À surveiller en usage réel, pas à optimiser à l'aveugle.
5. **La mesure a trouvé un bug d'architecture** : un scan `?wait=true` était annulé par la déconnexion du client (job `running` orphelin, hardlinks sans lignes). Corrigé : fibre détachée, attente par polling du job, récupération des jobs orphelins au démarrage.

## Backend B — état de préparation

Vérifié le 2026-11-27, pas supposé :

| Étape | Résultat |
| --- | --- |
| Toolchain | Go 1.27.3 via `nix shell nixpkgs#go` (pas d'installation globale) |
| Source | Navidrome **v0.64.2**, clone shallow 34 Mo |
| Build | `go build -tags=netgo,sqlite_fts5 .` — 56 Mo, ~5 min à froid (cgo/sqlite) |
| Démarrage | binaire + `navidrome.toml` pointant sur une copie des fixtures |
| `GET /ping` | **200** |
| `GET /rest/ping.view` | `openSubsonic: true`, erreur 40 sans identifiants — l'API Subsonic existe bien |
| UI web embarquée | **404** : le build source n'embarque pas les assets de l'UI (le binaire de release le fait) |

Écarts à combler pour que B soit comparable à A (détaillés dans le README du fork, supprimé avec lui) : couche REST `/api/v1` conforme au contrat, moteur de facettes/tags avec provenance et précédence, DSL, playlists hybrides (pins/exclusions/gel), sessions cookie + CSRF, acquisition/scrobble/import. **Ce n'est pas un adaptateur, c'est un fork substantiel.**

Timebox 6 semaines : ouverte le 2026-11-28, close le 2026-12-06 sans mesure de B ([ADR-0025](../adr/0025-cloture-arene-backend-effect.md)).

## Décision

- Backend A mesuré et **dans les cibles** (scan froid, chaud, API, premier octet, RAM au repos).
- **Backend B abandonné** ([ADR-0025](../adr/0025-cloture-arene-backend-effect.md)) : la décision s'appuie sur les mesures de A et sur le coût du portage, pas sur une comparaison à deux backends.
- Le protocole est validé par deux runs complets reproductibles (avant/après).
- S1-011 clos : cibles atteintes, profil publié.

## Journal

| Date | Événement | Commit |
| --- | --- | --- |
| 2026-11-27 | Protocole figé | contrat gelé |
| 2026-11-27 | Mesures backend A (10k + 2k), correctif scan détaché | S1-010 |
| 2026-11-27 | Optimisation scan : 146,7 s → 8,5 s, RAM au repos 192,6 Mo | S1-011 |

## Décision

À l'issue des 6 semaines :

1. Rapport `docs/spec/arena.md` rempli, mesures et commandes incluses.
2. Revue humaine : lecture du rapport, vérification d'un échantillon de mesures.
3. Décision écrite dans un ADR : gagnant, score, écarts, risque principal du gagnant.
4. Backend perdant : branche archivée, tag `arena/loser`, plus de CI, README d'archive.
5. Le contrat, la conformité et le client ne changent pas.

## Résultats — backend A (Effect)

Machine : MacBook Pro 14" M2 Pro, 16 Go, APFS, serveur local, Node 24.11, ffmpeg 7.x.
Dataset : 10 000 pistes WAV générées (`pnpm arena:library`), 1 000 albums, 40 artistes, base neuve.
Rapport brut : [arena-data/backend-a.json](arena-data/backend-a.json).

| Métrique | Cible | Mesuré | Verdict |
| --- | --- | --- | --- |
| Conformité S1 | éliminatoire | 18/18 | passe |
| Premier octet audio p95 | < 300 ms | 4,8 ms | passe |
| Latence API p95 (10k) | < 50 ms | 14,2 ms | passe |
| Scan à froid 10 000 | < 60 s | **146,7 s** | **échoue** (2,4×) |
| Scan à chaud 10 000 | < 10 s | 0,51 s | passe |
| RAM après scan | < 200 Mo | 246 Mo | limite |
| Taille base (10k) | — | 13,5 Mo | — |
| Débit stream | — | 3,18 Mo/s | non concluant : fichiers WAV de 1,7 Ko, dominé par l'overhead HTTP |

Run de contrôle sur 2 000 pistes : scan froid 29,3 s, scan chaud 0,52 s, API p95 4,7 ms — cohérent en ms/piste (14,7 ms), la base ne s'effondre pas avec la taille.

### Constats

1. **Le scan à froid rate la cible** : 14,7 ms/piste. Coût probable : un `ffprobe` par fichier, ~8 requêtes SQL par piste, une tentative d'extraction de pochette ffmpeg par album, triggers FTS. Le profiling par phase n'est pas encore instrumenté — c'est l'objet de S1-011, pas une conclusion.
2. **Le scan à chaud est excellent** : 0,05 ms/piste, l'index mtime+taille fait son travail.
3. **API et stream sont largement sous les cibles** : le contrat média n'est pas le goulot.
4. **La RAM est bruitée** : 246 Mo après scan 10k, 791 Mo après scan 2k. Mesurer au repos, pas juste après un pic, avant d'en tirer quoi que ce soit.
5. **Bug d'architecture trouvé pendant la mesure** : un scan `?wait=true` était annulé quand le client coupait la requête (timeout HTTP), laissant un job `running` et des hardlinks orphelins. Corrigé : les scans tournent dans une fibre détachée, `wait=true` attend le job, et le démarrage marque les jobs orphelins `failed/interrupted`.

## Décision

- Backend A mesuré ; **backend B abandonné** depuis ([ADR-0025](../adr/0025-cloture-arene-backend-effect.md)).
- Le protocole est validé par un run complet reproductible.
- Aucune conclusion d'arène n'est tirée d'un seul backend.
- Ouverture de **S1-011** : ramener le scan à froid 10k sous 60 s et la RAM au repos sous 200 Mo, avec mesures avant/après.

## Journal

| Date | Événement | Commit |
| --- | --- | --- |
| 2026-11-27 | Protocole figé | contrat gelé |
| 2026-11-27 | Mesures backend A (10k + 2k), correctif scan détaché | S1-010 |
