# Ticket S21-004 — Bouton Suivre et page Nouvelles sorties

Statut : à faire.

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
