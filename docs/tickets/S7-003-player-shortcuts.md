# S7-003. Personnaliser les raccourcis du lecteur

Statut : fait. Prouvé par [`player-shortcuts.test.ts`](../../apps/web/src/lib/player-shortcuts.test.ts).

## Objectif

Implémenter les réglages et la capture décrits dans la [spec des raccourcis](../spec/features/P1-player-shortcuts.md). Dépend des raccourcis actuels et de la section lecture des réglages. Ne pas modifier le contrat HTTP ni les séquences de navigation.

## Critères d'acceptation

- Une modification est appliquée sans rechargement et persiste après rechargement. L'ancienne touche n'agit plus. L'aide et les contrôles exposent la nouvelle.
- Un conflit, une touche réservée et une annulation n'écrasent aucun raccourci. La saisie dans les autres champs reste intacte.
- Désactiver un raccourci coupe son action sans désactiver son contrôle visible. Rétablir rend le jeu d'origine, y compris les combinaisons avec `Alt`.
- Les séquences `g f` et les fermetures de dialogue gardent la priorité. Le parcours réglage, capture et rétablissement fonctionne sans souris.

## Vérification

```sh
pnpm check
pnpm e2e apps/web/e2e/shortcuts.spec.ts apps/web/e2e/player.spec.ts
```
