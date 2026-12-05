# S10-006. Séparer les lectures administratives des lectures de bibliothèque

Statut : implémenté avec [S13-001](S13-001-family-accounts.md) sur `main` (contrat 1.2.0) ; revue indépendante faite le 5 décembre 2026, avec un test des mutations d'administration refusées au membre dans [admin-boundary.test.ts](../../apps/server-effect/src/http/admin-boundary.test.ts). Décisions dans l'[ADR-0017](../adr/0017-family-accounts.md).

## Objectif

Fermer les accès aux données d'administration avant l'enrôlement de membres prévu par [S15-002](S15-002-social-member-preflight.md). Les adhésions P5 ne changent pas les permissions du serveur en dehors du salon ou de la fusion explicitement autorisée.

## Proposition à relire

| Surface | Règle proposée |
| --- | --- |
| Export global | Propriétaire uniquement. L'export est une sauvegarde de la bibliothèque et des données associées, pas un export du compte courant. |
| Jobs, imports et demandes d'acquisition (listes et détails) | Propriétaire uniquement. Ces vues ne sont pas filtrées par compte et transportent des données de travail administratives. |
| Bibliothèque et lecture de pistes locales | Accès membre inchangé. Les favoris, playlists et vues personnelles restent limités au compte courant. |
| Tags historiques issus des imports | Vérifier les annotations visibles avant de créer des membres. Aucune suppression, migration ou modification silencieuse des tags dans ce ticket. |

## Critères d'acceptation

- La revue précède le changement des réponses du contrat public. Documenter le `403` pour les nouvelles restrictions et régénérer le client.
- Sur une base isolée et peuplée, vérifier les réponses `200` du propriétaire, `403` du membre et `401` sans session sur chaque lecture administrative. Une réponse de refus ne contient pas les données de l'opération.
- Vérifier que le membre peut encore explorer la bibliothèque, écouter une piste locale et gérer ses favoris. Ne pas étendre le partage des préférences ou des pistes privées par effet de bord.
- Vérifier le contrat servi sur Effect. L'enrôlement réel attend aussi la politique des annotations historiques et la revue globale des permissions.

## Hors périmètre

Pas de nouvelles routes P5, de migration, de modification des données live ni de changement du streaming distant. L'inventaire du cache suit déjà une règle propriétaire et est couvert par [S15-002](S15-002-social-member-preflight.md).

## Vérification

```sh
pnpm check
SONAR_BASE_URL="$BACKEND_TEST_URL" pnpm conformance
```
