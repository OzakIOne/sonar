# S28-001. Envoyer les écoutes à d'autres services que Last.fm

Statut : fait (hors essai avec un vrai compte par service). Revue sécurité indépendante faite le 25 décembre 2026 (rejet `422` des champs d'identifiant inattendus et plafond 1 Mio sur les réponses HTTP ; validation humaine finale par le propriétaire). Décision : [ADR-0035](../adr/0035-services-de-scrobble-par-plugin.md). Règles : [S28](../spec/features/S28-scrobblers-par-plugin.md).

## Objectif

Connecter un compte à Libre.fm, Rocksky, Maloja, Koito ou un serveur compatible ListenBrainz, par un plugin, selon S28.

## Lots

- **A. Serveur** : déclaration `scrobblers`, connexions chiffrées, file d'attente par service.
- **B. Plugin fourni** : `plugins/scrobblers/`.
- **C. Interface** : « Autres services » dans les réglages, en français et en anglais.

## Critères d'acceptation

- Une écoute part vers chaque service connecté, une fois.
- Un service muet ne retient pas les autres.
- Aucun identifiant n'apparaît dans une réponse, ni en clair en base ; aucun mot de passe n'est enregistré.
- Un membre ne peut pas choisir d'adresse.
- Une connexion dont le plugin a disparu peut être effacée.
- La migration s'annule sans perdre d'écoute.

## Vérification

```sh
pnpm check
pnpm conformance
```

Les services sont imités par de vrais serveurs HTTP dans les tests, d'après leur code source ou leur documentation. Aucun compte réel n'a été essayé.
