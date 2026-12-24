# S29-001. Noter une piste, un album, un artiste

Statut : fait. Revue sécurité indépendante faite le 25 décembre 2026 (isolation par compte vérifiée sur API, Subsonic, DSL, mix et recommandations ; rejet `rating=%20` sur Subsonic ; validation humaine finale par le propriétaire). Règles : [S29](../spec/features/S29-notes-et-favoris.md).

## Objectif

Noter de 1 à 5 et mettre en favori une piste, un album ou un artiste depuis l'interface web, selon S29.

## Lots

- **A. Serveur** : routes d'annotation, `favorite=true` sur les listes, champ `rating` du DSL, mix, recommandations et pistes similaires.
- **B. Interface** : note et favori dans le lecteur et sur les pages album et artiste, filtre **Favoris**, en français et en anglais.

## Critères d'acceptation

- Une note posée dans l'interface se lit dans un client Subsonic, et l'inverse.
- Un compte ne voit jamais la note d'un autre.
- Une piste notée 1 ou 2 n'est proposée par aucune des trois sources.
- Un échec d'enregistrement remet l'ancienne valeur à l'écran et le dit.
- Aucune migration.

## Vérification

```sh
pnpm check
pnpm conformance
```
