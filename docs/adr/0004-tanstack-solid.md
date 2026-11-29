# ADR-0004 — Client TanStack Start v1 + Solid 1.9 épinglé

Statut : remplacé par [l’ADR-0013](0013-effect-ui.md) (2026-11-29).

## Contexte

L'utilisateur veut TanStack Start avec Solid. État réel : Start v1 stable supporte Solid en first-class, mais la doc Solid est dérivée mécaniquement du React (guides manquants, adaptateur Query en retard). Solid 2 existe mais Start v1 exige `solid-js` 1.9 ; Solid 2 impose le RC de Start v2. Effect UI est un framework Elm expérimental, sans adaptateur Solid, non publié sur npm.

## Décision

TanStack Start v1 + `solid-js` 1.9.x épinglé. Pas de Solid 2. Pas d'Effect UI. Interdits React : hooks, `useState`, `useEffect`, props drilling. Le shell vendu est la console dense, le média passe par `<audio>` + MediaSession.

## Conséquences

- On hérite des trous de doc : toute intégration non documentée doit être prouvée par un test qui tourne avant d'entrer.
- TanStack Query côté Solid peut retarder derrière React : on tolère la version disponible, on ne bloque pas la tranche.
- Migration Solid 2 reportée à Start v2 stable, avec un ticket dédié.
