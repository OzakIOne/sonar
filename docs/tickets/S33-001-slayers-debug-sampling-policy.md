# S33-001. Brancher `@slayers/effect-debug`, `@slayers/tail-sampling` et `@slayers/policy`

Statut : fait. Prouvé par `pnpm check`, `pnpm conformance`, [`telemetry.test.ts`](../../apps/server-effect/src/observability/telemetry.test.ts), [`access.test.ts`](../../apps/server-effect/src/auth/access.test.ts) et [`policy-coverage.test.ts`](../../apps/server-effect/src/http/policy-coverage.test.ts). Décision : [ADR-0038](../adr/0038-slayers-observabilite-et-politiques.md).

## Objectif

Intégrer les trois couches Effect 4 de `neolectron/slayers` dans `apps/server-effect` sans changer le contrat HTTP ni le comportement par défaut en production.

## Lots

- **A. Vendoring** : `vendor/slayers/{effect-debug,tail-sampling,policy}`, workspace pnpm, exclusions lint/fmt et `Dockerfile`.
- **B. Observabilité** : `TailSampling.layer` au-dessus d'OTLP (`TailSampling.drop` sur `/health` et `/version`) et `DebugLayer` + `ServiceMap.observe` derrière `SONAR_DEBUG=true`.
- **C. Politiques** : `apps/server-effect/src/auth/access.ts` sur `@slayers/policy`, branchement des gardes HTTP et de fédération, preuve `Policy.Required` sur les écritures sensibles, et test de couverture de toutes les routes HTTP.

## Critères d'acceptation

- `SONAR_DEBUG` vaut `false` par défaut ; activé, il expose arbres de spans, tableau de bord et MCP sans exposer les secrets Subsonic.
- `TailSampling.layer` conserve les traces en erreur/lentes et laisse passer `EFFECT_SAMPLE_RATE` ; `/health` et `/version` portent `TailSampling.drop`.
- Chaque décision de garde émet un span `Policy.<nom>` avec `policy.decision` (`allow` / `deny`).
- Le test de couverture échoue si une route `HttpRouter.add` n'a ni garde ni entrée publique justifiée.
- `pnpm check` et `pnpm conformance` (61/61) restent verts.

## Vérification

```sh
pnpm check
pnpm conformance
```
