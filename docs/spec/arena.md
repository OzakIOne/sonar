# Arène — protocole et mesures

Statut : en attente des backends. Ce document fige **comment** on comparera, avant de comparer. Toute mesure publiée cite la commande qui l'a produite.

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

- Backend A mesuré ; **backend B non démarré**, comparaison différée au moment où il existera.
- Le protocole est validé par un run complet reproductible.
- Aucune conclusion d'arène n'est tirée d'un seul backend.
- Ouverture de **S1-011** : ramener le scan à froid 10k sous 60 s et la RAM au repos sous 200 Mo, avec mesures avant/après.

## Journal

| Date | Événement | Commit |
| --- | --- | --- |
| 2026-11-27 | Protocole figé | contrat gelé |
| 2026-11-27 | Mesures backend A (10k + 2k), correctif scan détaché | S1-010 |
