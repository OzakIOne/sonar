# S30-002. Éditeur de bornes dans le client web

Statut : à faire, après S30-001. Règles : [S30](../spec/features/S30-decoupe-des-pistes.md).

## Objectif

Couper le début ou la fin d'une piste depuis le navigateur, sur une forme d'onde, selon S30.

## Lots

- **A. Éditeur** : action **Couper** sur une piste pour le propriétaire seulement, forme d'onde de `/waveform`, deux poignées, deux champs en secondes synchronisés avec les poignées.
- **B. Écoute** : écouter chaque jonction (3 s avant la coupe, puis 3 s après) avant d'enregistrer.
- **C. Enregistrement** : `PATCH /trim`, **Rétablir**, erreurs du serveur affichées telles quelles, textes en français et en anglais.

## Critères d'acceptation

- Glisser une poignée met à jour le champ, et taper dans le champ déplace la poignée.
- Après enregistrement, le lecteur et les listes montrent la durée coupée sans recharger la page.
- Un membre de la famille ne voit pas l'action **Couper**.
- Aucun appel ne contourne `@sonar/api-client`.

## Vérification

```sh
pnpm check
```
