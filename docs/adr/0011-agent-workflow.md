# ADR-0011 — Boucle de développement pilotée par la documentation

Statut : accepté (2026-11-27)

## Contexte

Le projet est exécuté par des agents, supervisés par un humain qui ne code pas. Sans artefacts durables, chaque agent redécouvre le domaine, invente des endpoints et répète les mêmes erreurs ; le contexte sature et la qualité chute.

## Décision

Adopter la boucle : grill (une question à la fois sur les décisions difficiles) → glossaire + ADR → prototypes jetables → spec → tickets → implémentation ticket par ticket → review indépendante → rétro qui corrige le système. Les décisions sont externalisées dans `docs/` avant l'implémentation ; une session d'implémentation ne doit avoir que des décisions mineures à prendre.

## Conséquences

- Le contexte des sessions d'implémentation reste petit et focalisé.
- Un agent qui reprend le projet lit `AGENTS.md`, `docs/glossary.md`, les ADR et le ticket : rien d'autre n'est nécessaire.
- La rétro produit des checks automatiques (lint, conformité, scripts), pas des consignes orales.
- Coût : la documentation est mise à jour dans le même commit que le code, jamais « plus tard ».
