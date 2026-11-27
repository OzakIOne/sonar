# ADR-0007 — Playlists hybrides : manuel, auto, pins et exclusions

Statut : accepté (2026-11-27)

## Contexte

L'utilisateur veut le workflow YouTube Music (créer une playlist, y ajouter des pistes à la main) **et** une liaison aux tags (taguer une piste l'ajoute automatiquement à une playlist). Les deux modèles ont des besoins opposés : l'ordre manuel et la règle calculée.

## Décision

Trois modes cohabitent sur le même objet : `manual` (défaut), `auto` (règle unique), `hybrid` (règle + pins + exclusions). Les pins et exclusions gagnent toujours sur la règle ; une exclusion gagne sur un pin. `freeze` matérialise le contenu courant en manuel. Les déclencheurs automatiques par défaut sont limités aux facettes `mood` et `contexte`, mais une règle manuelle peut référencer n'importe quel champ.

## Conséquences

- « Rap FR mais soirée » = une règle, pas une copie à maintenir.
- Une piste peut être dans N playlists, manuellement et automatiquement, sans doublon par playlist.
- L'ordre d'une playlist hybride est un mélange : pins dans leur ordre, puis règle triée. Documenté, testé.
- Le gel est une porte à sens unique (perte de la règle) : confirmation explicite dans l'UI.
- Pas de « playlist de playlist » en v1.
