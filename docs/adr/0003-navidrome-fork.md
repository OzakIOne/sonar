# ADR-0003 — Backend B : fork de Navidrome en Go

Statut : remplacé par [ADR-0025](0025-cloture-arene-backend-effect.md) (2026-12-06 ; accepté le 2026-11-27)

## Contexte

Navidrome fournit depuis des années scan, transcodage, `Range`, auth, API Subsonic, cache et clients mobiles. Le refaire est coûteux ; l'enrichir en tags est incertain.

## Décision

Fork de Navidrome, limité à ce qui est comparable : mêmes endpoints du contrat, même sémantique de tags, même suite de conformité. Aucune feature Navidrome hors contrat n'est exposée par le client. Les migrations de son schéma SQLite existant sont conservées ; le moteur de tags est ajouté par nouvelles tables et nouveaux endpoints.

## Conséquences

- Coût d'entrée très bas sur la plomberie, coût de sortie plus élevé (Go, schéma existant, dette amont).
- Risque de divergence : le contrat doit être respecté à la lettre, y compris pagination, erreurs et `ETag`.
- Si l'arène est perdue, le fork est archivé (branche morte) et ne reste pas une deuxième base à maintenir.
- Si l'arène est gagnée, la dette amont (upstream Navidrome) devient le principal risque à documenter.
