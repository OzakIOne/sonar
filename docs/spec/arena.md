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

## Journal

| Date | Événement | Commit |
| --- | --- | --- |
| 2026-11-27 | Protocole figé | à compléter |
