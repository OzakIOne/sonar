# ADR-0002 — Backend A en TypeScript/Effect 4 + SQLite

Statut : accepté (2026-11-27)

## Contexte

Effect 4 est LTS ; `@effect/platform`, RPC et cluster sont fusionnés dans le cœur. Le serveur doit : valider aux frontières, streamer de l'audio avec `Range`, parler SQLite, lancer des jobs (scan, acquisition, transcodage) et exposer une API typée.

## Décision

Backend A = Node ≥ 22, Effect 4, SQLite en WAL, ffmpeg en sous-processus, `HttpApi` + `HttpStaticServer` pour le média. Une seule couche repository pour SQL, services pour la logique, handlers HTTP minces. Schéma validé par Schema, jamais de `as`.

## Conséquences

- Les erreurs sont typées et les effets tracés, ce qui rend le comportement testable sans mock.
- SQLite suffit pour 10k–100k pistes ; Postgres reste possible plus tard via la même couche repository.
- Les modules `HttpApi` sont marqués instables : les upgrades de minor se font avec la conformité comme filet.
- L'équipe doit connaître Effect ; la doc interne vit dans `~/.agents/effect.md` et ce repo.
