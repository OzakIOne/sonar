# S8-001. Geler le contrat du transfert d'écoute

Statut : fait. Contrat gelé par `12163be0` en 1.1.0, porté à 1.2.0 par les tranches suivantes ; le backend Effect sert les opérations, les scénarios de [conformité P4](../spec/contract/p4-conformance.md) tournent contre lui, et `GET /openapi.json` reste identique au fichier gelé. L'implémentation web est arrivée en `4e753a5f` puis `0ae17709`, la machine de transfert est l'objet du ticket [S17-002](S17-002-machine-handoff.md), et l'e2e `device-handoff.spec.ts` passe. La revue humaine du contrat reste due.

## Objectif

Définir les opérations de la première tranche serveur dans OpenAPI, puis les scénarios de conformité partagée. Dépend de la [spec P4](../spec/features/P4-device-handoff.md), de l'[ADR-0015](../adr/0015-confirm-device-handoff.md) et des sessions Sonar existantes. La revue humaine du contrat précède son gel.

## Critères d'acceptation

- OpenAPI distingue l'offre du lecteur source, la demande en attente, l'attribution et l'expiration. La source et la destination peuvent relire l'état qui les concerne après une réponse perdue.
- Le contrat lie les mutations au compte et à une session authentifiée, avec la protection CSRF actuelle. Un autre navigateur du même compte ne peut pas usurper la confirmation du lecteur source ; un autre compte ne peut ni lire ni modifier la demande.
- Seule la confirmation de la source dans le délai attribue le contrôle. Deux demandes concurrentes ne produisent pas deux attributions. Une confirmation répétée est idempotente et une confirmation fondée sur une ancienne version est refusée.
- L'instantané utilise des identifiants de piste et une position en millisecondes. Son schéma borne la taille de la file et identifie l'entrée en cours, même si la même piste apparaît plusieurs fois. L'instantané ne transporte pas d'URL, de jeton ou de préférence locale.
- Les [scénarios de conformité P4](../spec/contract/p4-conformance.md) donnent le résultat HTTP attendu pour chaque transition et refus. Le client typé est régénéré depuis OpenAPI, sans édition manuelle de la sortie.

## Hors périmètre

Pas de backend applicatif, de modification de la base ni de client web dans ce ticket. La tranche suivante implémente les transitions et fait passer la suite contre le vrai backend. Pas de SSE, de télécommande ou de reprise forcée après expiration.

## Vérification

```sh
pnpm check:contract
pnpm --filter @sonar/api-client generate
pnpm --filter @sonar/api-client typecheck
```

La tranche serveur prouve ensuite `GET /openapi.json` identique au contrat gelé et exécute `pnpm conformance` sur chaque backend disponible. Un résultat Effect ne vaut pas parité Go.
