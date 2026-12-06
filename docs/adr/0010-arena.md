# ADR-0010 — Arène : critères, timebox, sort du perdant

Statut : clos par [ADR-0025](0025-cloture-arene-backend-effect.md) (2026-12-06 ; accepté le 2026-11-27)

## Contexte

Deux backends concurrents, un seul client, un contrat commun. Sans règle de décision, l'arène produit deux demi-produits et aucune comparaison.

## Décision

Timebox 6 semaines par backend, en parallèle après gel du contrat. Évaluation pondérée : conformité/correction 40 %, vitesse d'ajout d'une feature de tags 25 %, performance (p95 stream, RAM, scan 10k) 20 %, écosystème/maintenabilité 15 %. La conformité est un prérequis éliminatoire : un backend qui ne la passe pas ne peut pas gagner. Le perdant est archivé sur une branche morte, plus maintenu.

## Conséquences

- Les deux implémentations doivent viser exactement le même périmètre, sinon la mesure est invalide.
- Le temps passé sur le perdant est un coût assumé, budgété à 6 semaines.
- Le client ne doit jamais dépendre d'une extension propre à un backend.
- Toute mesure est archivée dans `docs/spec/arena.md` avec la commande qui l'a produite.
