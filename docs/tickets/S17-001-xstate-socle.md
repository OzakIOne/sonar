# Ticket S17-001 — Socle : versions épinglées, machine de démonstration, verdict oxlint

Statut : fait, sur la base amendée le 6 décembre 2026. Correctif `9db3c53e`. L'[ADR-0019](../adr/0019-machines-etat-xstate-effect.md) a retenu `@typeonce/effect-machine@0.48.0` face à XState v6 beta : le paquet est épinglé sans caret dans `apps/web` et `apps/server-effect`, et `machine-socle.test.ts` prouve la transition admise, la transition refusée sans changement d'état, l'échéance au `TestClock` et l'arrêt du scope. Les deux critères qui visaient XState, le delta de bundle de la beta et le verdict `@xstate/effect/oxlint`, sont tombés avec l'amendement : aucun des deux paquets n'est installé, donc le critère de socle porte sur `@typeonce/effect-machine` et le garde-fou `createActor` n'a plus d'objet.

## Objectif

Installer les deux paquets une seule fois, prouver sur une machine jetable que l'hôte Effect fonctionne (minuteurs au `TestClock`, scope qui arrête l'acteur, transition refusée), mesurer le coût, et rendre un go/no-go écrit.

## Hors périmètre

- Toute machine réelle : S17-002, S17-003, S17-004.
- Activation des règles `@xstate/effect/oxlint` : décidée ici, mise en œuvre dans le ticket qui les utilise.
- Changement de `openapi.yaml` ou de la conformité.

## Dépendances

- [Spec P10](../spec/features/P10-machines-etat.md)
- [ADR-0019](../adr/0019-machines-etat-xstate-effect.md)
- `apps/web/package.json`, `apps/server-effect/package.json` (`effect 4.1.7`), `tools/oxlint/effect-antislop.json`, oxlint 1.95.0

## Critères d'acceptation

1. `xstate@6.0.0-beta.10` et `@xstate/effect@1.0.0-beta.4` sont déclarés en versions exactes, sans `^` ni `~`, et `pnpm install --frozen-lockfile` passe.
2. Une machine jetable de démonstration, dans un fichier de test, montre : transition admise, transition refusée (`EventRejectedError`), échéance avancée par `TestClock` sans attente réelle, effet interrompu à la fermeture du scope.
3. Un test prouve qu'un `createActor` de XState nu, sans hôte Effect, laisse l'acteur en statut `error` : c'est le garde-fou qui empêche la mauvaise API de rentrer.
4. Le delta de bundle de `apps/web` est mesuré avant/après `pnpm --filter @sonar/web build` et cité en chiffres dans ce ticket.
5. Le verdict oxlint est écrit pour la règle `xstate-effect/no-inline-effect` : soit `@xstate/effect/oxlint` charge à côté de `tools/oxlint/effect-antislop.json` et `pnpm lint` reste vert, soit l'incompatibilité est constatée avec la version d'oxlint et le refus est consigné.
6. Si une prémisse de l'ADR-0019 tombe (pair insoluble, hôte inutilisable, bundle disproportionné), un amendement de l'ADR est commité et le ticket se termine `blocked` avec la décision humaine nécessaire, au lieu d'un contournement.
7. `pnpm check` passe, et la démonstration est supprimée ou conservée comme fixture de test assumée, jamais comme code mort.

## Commande de vérification

```bash
pnpm install --frozen-lockfile && pnpm lint && pnpm typecheck && pnpm test && pnpm fmt:check
```
