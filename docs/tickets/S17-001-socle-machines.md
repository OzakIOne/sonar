# Ticket S17-001 — Socle : version épinglée, machine de démonstration, verdict sur la bibliothèque retenue

Statut : fait. Correctif `9db3c53e`. L'[ADR-0019](../adr/0019-machines-etat-xstate-effect.md) a été amendé le 6 décembre 2026 : `@typeonce/effect-machine@0.48.0` est épinglé sans caret dans `apps/web` et `apps/server-effect`, et `apps/web/src/lib/machine-socle.test.ts` prouve la transition admise, la transition refusée sans changement d'état, l'échéance au `TestClock` et l'arrêt du scope. Les critères de la version initiale qui visaient XState v6 beta, le delta de bundle de la beta et le verdict `@xstate/effect/oxlint`, sont tombés avec l'amendement : aucun paquet XState n'est installé, donc il n'y a ni bundle à mesurer ni règle à charger.

## Objectif

Installer la bibliothèque de machines d'état une seule fois, prouver sur une machine jetable que l'hôte Effect fonctionne (minuteurs au `TestClock`, scope qui arrête la machine, transition refusée sans effet), et rendre un go/no-go écrit. La version initiale du ticket prévoyait `xstate@6.0.0-beta.10` et `@xstate/effect@1.0.0-beta.4` ; l'amendement du 6 décembre 2026 a retenu `@typeonce/effect-machine`, qui garde un seul runtime Effect et des états en Effect Schema.

## Hors périmètre

- Toute machine réelle : S17-002, S17-003, S17-004.
- Les règles oxlint amont d'un pont XState : sans objet, aucun paquet XState n'est installé.
- Changement de `openapi.yaml` ou de la conformité.

## Dépendances

- [Spec P10](../spec/features/P10-machines-etat.md)
- [ADR-0019](../adr/0019-machines-etat-xstate-effect.md)
- `apps/web/package.json`, `apps/server-effect/package.json` (`effect 4.1.7`), `tools/oxlint/effect-antislop.json`, oxlint 1.95.0

## Critères d'acceptation

1. `@typeonce/effect-machine@0.48.0` est déclaré en version exacte, sans `^` ni `~`, dans `apps/web` et `apps/server-effect`, et `pnpm install --frozen-lockfile` passe.
2. Une machine jetable de démonstration, dans un fichier de test, montre : transition admise, transition refusée laissant l'état inchangé, échéance avancée par `TestClock` sans attente réelle, effet interrompu à la fermeture du scope.
3. Le test de socle vit dans `apps/web/src/lib/machine-socle.test.ts` et porte sur le comportement public (`Machine.can`, `Machine.plan`, `LocalMachine.start`), jamais sur la forme interne d'un snapshot.
4. Si une prémisse de l'ADR-0019 tombe (pair insoluble, hôte inutilisable, version retirée du registre), un amendement de l'ADR est commité et le ticket se termine `blocked` avec la décision humaine nécessaire, au lieu d'un contournement.
5. `pnpm check` passe, et la démonstration est supprimée ou conservée comme fixture de test assumée, jamais comme code mort.

## Commande de vérification

```bash
pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test && pnpm fmt:check
```
