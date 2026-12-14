# Ticket S21-004 — Bouton Suivre et page Nouvelles sorties

Statut : fait. Révisions jj `lqxnkpsz` (bouton Suivre) et `txwpzvqq` (page `/releases`, navigation, raccourci `g n`) ; prouvé par `releases.test.ts` (sections, lien possédé, Demander, état sans Lidarr, aucun suivi).

## Objectif

Ajouter le bouton **Suivre** sur la page artiste et la page `/releases` décrite dans [P9-artist-follow](../spec/features/P9-artist-follow.md).

## Critères d'acceptation

1. Le bouton reflète `followed`, bascule par `PUT`/`DELETE /follow` et signale un échec par un toast.
2. `/releases` est accessible depuis la navigation (rail et menu « Plus ») et la palette de commandes.
3. Les sorties à venir et récentes sont séparées ; une sortie possédée mène à l'album, une autre propose **Demander**.
4. Sans Lidarr (`provider_unavailable`), la page explique la situation et liste les artistes suivis.
5. Tout texte visible passe par l'i18n (fr et en).

## Vérification

```sh
pnpm exec vitest --run apps/web/src/effect-pages/releases.test.ts
pnpm check
```

## Preuve

`pnpm check` vert le 14 décembre 2026 (lint:effect:ast, test:effect:ast, fmt:check, check:contract, lint+typecheck, test) et `pnpm conformance` : 57/57 checks passed, dont « artists: overview aggregates the local library » et « artists: follow, list, unfollow and releases without Lidarr ».

Correctifs de revue (`b0e6630e`) : un `403` sur **Demander** affiche « Seul le propriétaire du serveur peut demander une sortie. », testé dans `releases.test.ts`. `pnpm check` vert après la revue indépendante (lint:effect:ast, test:effect:ast, fmt:check, check:contract, lint+typecheck, test : 183 fichiers, 1281 tests) et `pnpm conformance` : 59/59 checks passed, le 14 décembre 2026.
