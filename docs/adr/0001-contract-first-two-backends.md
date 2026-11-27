# ADR-0001 — Contrat d'API gelé avant le code, deux backends derrière

Statut : accepté (2026-11-27)

## Contexte

Le produit se distingue par son moteur de tags et de playlists, pas par la plomberie audio. Deux implémentations serveur sont possibles : une neuve en TypeScript/Effect, un fork de Navidrome en Go. L'utilisateur refuse de choisir à l'aveugle et veut comparer.

## Décision

Écrire d'abord un contrat HTTP normatif (`docs/spec/contract/openapi.yaml`), un schéma de base logique et une suite de conformité. Les deux backends l'implémentent séparément, sans partager de code métier. Le contrat est le juge : une feature absente du contrat n'existe pas, une feature du contrat doit passer la conformité.

## Conséquences

- Tout le monde (humains, agents, deux langages) travaille contre un seul texte.
- Le client est écrit une fois et fonctionne sur les deux backends.
- Le contrat devient le point de contention : chaque évolution est un commit de contrat + conformité, pas un changement silencieux.
- Coût initial plus élevé, amorti dès la deuxième feature.
