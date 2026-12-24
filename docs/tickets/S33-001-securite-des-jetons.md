# S33-001. Durcir les jetons d'API

Statut : fait ; relu par deux agents qui n'ont pas écrit le code, leurs défauts sont corrigés. Revue des permissions faite par l'agent. Décision : [ADR-0037](../adr/0037-durcir-les-jetons.md). Règles : [S33](../spec/features/S33-securite-des-jetons.md).

## Objectif

Qu'un jeton ou une session volés ne deviennent pas un accès durable, et que le propriétaire du compte voie ce qui s'est passé.

## Lots

- **A. Jetons** : parent, mot de passe, réseaux, nouvelles adresses.
- **B. Clé du serveur et jetons faux** : plafond, réglage, limite par adresse.
- **C. Journal et alertes** : routes et événements des autres actions.
- **D. Interface** : alertes, journal, formulaire, clé du serveur, en français et en anglais.

## Critères d'acceptation

- Aucun jeton créé par un jeton ne lui survit.
- Une session sans le mot de passe ne crée pas de jeton `full`.
- Chaque action du tableau de S33 laisse une ligne avec le jeton et l'adresse.
- Une clé coupée est refusée à la requête suivante.
- Vingt jetons faux bloquent l'adresse, pas la session ; un même jeton faux répété ne bloque rien.
- La migration s'annule sans donner de droits à un jeton.

## Vérification

```sh
pnpm check
pnpm conformance
pnpm e2e
```
