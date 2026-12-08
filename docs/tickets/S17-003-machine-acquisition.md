# Ticket S17-003 — Machine du cycle d'acquisition (serveur)

Statut : fait. Correctif `49106cc7`. `acquisition/lifecycle.ts` déclare les états et leurs terminaux absorbants ; `repositories/acquisitions.ts` n'écrit plus un statut que par `transitionRequest`, qui refuse un passage illégal avec une erreur typée et n'exécute aucun `UPDATE`, et les `COALESCE` sur `status` ont disparu. `lifecycle.test.ts` couvre la monotonie de `progress`, l'annulation état par état, la ligne déjà `done` laissée intacte et la contrainte `CHECK` de `schema.sql` conservée comme seconde barrière. `pnpm check` vert le 8 décembre 2026 (152 fichiers, 1150 tests, contrat 1.2.0 valide).

## Objectif

Donner au cycle `queued → resolving → downloading → importing → done | failed | canceled` une garde réelle : remplacer le `UPDATE ... COALESCE` de `repositories/acquisitions.ts`, qui laisse une demande terminée repartir en téléchargement, par une transition vérifiée.

## Hors périmètre

- Tout changement de `openapi.yaml` : le cycle observable reste celui de la conformité.
- Reprise d'une demande après redémarrage du serveur depuis un snapshot persisté.
- Les providers d'acquisition eux-mêmes (`qobuz`, `deezer`, `youtube`).

## Dépendances

- Ticket S17-001 (versions épinglées)
- `apps/server-effect/src/repositories/acquisitions.ts`, `apps/server-effect/src/acquisition/`, `apps/server-effect/src/background/`
- `packages/contract/db/schema.sql` (contrainte `CHECK` sur `acquisition_requests.status`)
- [Spec P10](../spec/features/P10-machines-etat.md)

## Critères d'acceptation

1. `apps/server-effect/src/acquisition/lifecycle.ts` déclare la machine et ses états ; `canceled`, `done` et `failed` sont terminaux et absorbants.
2. Une seule façon d'écrire un statut : la fonction de transition du repository accepte un statut cible et le refuse si le passage est illégal. Les appels `COALESCE` sur `status` sont supprimés, pas laissés à côté (aucun code mort, aucun chemin parallèle).
3. Un passage illégal échoue avec une erreur typée (`Schema.TaggedError`) nommant l'état courant et l'état visé ; aucun `UPDATE` n'est exécuté et la demande reste inchangée (test avec une ligne déjà `done`).
4. L'annulation est possible depuis chaque état non terminal et impossible depuis un état terminal, testé état par état.
5. Le worker d'arrière-plan lit le snapshot de la machine au lieu de décider lui-même du prochain statut ; `progress` reste monotone (invariant testé).
6. Les délais de réessai passent par le `Clock` : la politique de réessai se teste au `TestClock`, sans attente réelle.
7. `pnpm conformance` reste vert sur les cas d'acquisition (idempotence, doublon, provider en échec, cache éphémère) et `GET /openapi.json` reste identique au fichier gelé.
8. La contrainte `CHECK` de `schema.sql` n'est pas retirée : elle devient la seconde barrière, et un test direct en base prouve qu'elle tient encore.

## Commande de vérification

```bash
pnpm lint && pnpm typecheck && pnpm test apps/server-effect/src/acquisition && pnpm conformance && pnpm check:contract && pnpm fmt:check
```
