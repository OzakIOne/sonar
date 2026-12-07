# Ticket S18-007 — Refermer la porte de lint sur `plugins/streamrip`

Statut : fait. Correctif `27b2cd31`. Revérifié le 7 décembre 2026 sur le code en place par trois relecteurs indépendants : `pnpm check` vert (148 fichiers, 1127 tests) et `pnpm conformance` à 55/55.

## Objectif

[S18-002](S18-002-porte-lint-plugins.md) a supprimé l'override `plugins/**` et ajouté `plugins/streamrip/src` aux quatre scripts. La mesure faite ensuite montre que la porte reste ouverte : les règles anti-slop filtrent par chemin **à l'intérieur de leur configuration**, et aucune de ces listes ne mentionne `plugins/`.

## Constat

`tools/oxlint/effect-antislop.json` scope chaque règle par `domainPaths`, `implementationPaths`, `databasePaths` ou `paths`, toutes limitées à `/apps/server-effect/src/`, `/apps/web/src/` et `/packages/api-client/src/`. Passer `plugins/streamrip/src` à `oxlint` ne suffit donc pas : les règles s'excluent elles-mêmes sur ces fichiers.

Conséquences mesurables :

| # | Violation que la porte ne voit pas | Fichier |
| --- | --- | --- |
| 1 | `Effect.provideContext` interdit par `no-effect-context-reprovide` | `src/runtime.ts:52` |
| 2 | `Effect.runPromise` hors d'un point d'entrée déclaré (`no-domain-effect-run`) | `src/runtime.ts:48`-`:55` |
| 3 | Quatre lectures directes de `process.env` | `src/cli.ts:74`, `:76`, `:258`, `:571` |
| 4 | 35 assertions `as const` alors que le critère 2 de S18-001 exige zéro `as` | `src/cli.ts` (22), `src/media.ts` (11), `src/database.ts` (1), `src/config.ts` (1) |

## Correctif attendu

1. Ajouter `"/plugins/streamrip/src/"` aux listes de chemins de `tools/oxlint/effect-antislop.json`, règle par règle, et documenter la portée dans `tools/oxlint/README.md`.
2. Mettre `src/runtime.ts` dans les exclusions prévues pour le point d'entrée unique, comme `apps/server-effect/src/background/runtime.ts` : c'est la frontière, pas du domaine.
3. Faire disparaître les violations que la porte voit alors : `Effect.provideContext` remplacé par une fourniture unique, et les `as const` supprimés quand le type contextuel suffit déjà.
4. Si une règle ne peut pas couvrir `plugins/`, l'écrire dans le ticket au lieu de la laisser passer pour couverte.

## Hors périmètre

- Les règles encore désactivées globalement dans `tools/oxlint/effect-tsgo.json`, traitées par [S9-004](S9-004-effect-tsgo-regles-desactivees.md).
- Les quatre `process.env` du CLI : un CLI lit son environnement, la règle doit les exclure explicitement plutôt que les tolérer.

## Critères d'acceptation

1. `pnpm exec oxlint --config tools/oxlint/effect-antislop.json --deny-warnings plugins/streamrip/src` signale une violation réelle quand on réintroduit volontairement un `Effect.provideContext` dans `src/` (vérifié puis retiré).
2. `grep -c "plugins/streamrip/src" tools/oxlint/effect-antislop.json` > 0 et chaque règle à liste de chemins est couverte ou justifiée.
3. `pnpm check` vert.
4. `grep -rn "as const" plugins/streamrip --include='*.ts'` rend 0 ligne, ou le ticket explique chaque reste.

## Commande de vérification

```bash
pnpm exec oxlint --config tools/oxlint/effect-antislop.json --deny-warnings plugins/streamrip/src && pnpm check
```

## Portée règle par règle

`plugins/streamrip/src/` est ajouté aux listes `domainPaths`, `implementationPaths`,
`streamPaths` et `paths` des règles qui s'appliquent au plugin. Une règle à liste de
chemins qui ne couvre pas le plugin entièrement est justifiée ci-dessous.

| Règle | Portée | Raison |
| --- | --- | --- |
| `no-domain-effect-run`, `no-effect-context-reprovide`, `no-sequential-effect-yield-in-loop` | `plugins/streamrip/src/`, sauf `runtime.ts` | `runtime.ts` est la frontière : il construit la couche de services une fois et la fournit au programme qu'on lui passe, comme `apps/server-effect/src/background/runtime.ts`. `plugin.ts`, hors `src/`, reste le point d'entrée qui appelle `Effect.runPromise`. |
| `no-service-flat-map-facade` | chemins couverts, détection partielle | La règle ne reconnaît un service que par `serviceNames` (`ServerConfig`, `BackgroundRuntime`, `PluginHost`, `Toasts`) ou par le suffixe `Database`, `Reader`, `Writer`, `Store`, `Repository`, `Service`. Les services du plugin sont `HttpClient`, `DownloadDb`, `ClientRegistry` : aucune façade `Effect.flatMap(HttpClient, ...)` (`downloadable.ts:115`, `clients.ts:1039`) n'est signalée. Élargir `serviceNames` toucherait aussi `apps/`, c'est une décision séparée. |
| `no-direct-process-env` | `plugins/streamrip/src/` sauf `cli.ts` et `config.ts` | Un CLI lit son environnement, et `config.ts` est le seul module qui transforme les variables d'environnement en `StreamripConfig` : les deux sont exclus explicitement, comme `apps/server-effect/src/cli/` et `apps/server-effect/src/auth/server-config.ts`, plutôt que tolérés faute de portée. |
| `no-sql-in-http-routes` | non couverte | La règle vise `/apps/server-effect/src/http/`. Le plugin n'expose aucune route HTTP, il n'y a donc pas de répertoire à couvrir. |
| `no-effect-sleep-in-web-pages` | non couverte | La règle vise `/apps/web/src/effect-pages/`. Le plugin n'a pas d'interface. |
| `no-effect-sleep-in-tests` | déjà couverte | Sa liste est `.test.ts`, qui correspond aux tests du plugin sans changement de configuration. |

État après correctif : la porte signale zéro diagnostic sur
`plugins/streamrip/src`, et `grep -rn "as const" plugins/streamrip` rend 0 ligne.
Deux violations réelles ont été corrigées hors configuration :
`loginStatus` dans `clients.ts` passe par `Effect.forEach`, et
`http-client.test.ts:550` compose la couche `Logger` avec `Layer.provide` au lieu
d'imbriquer deux `Effect.provide`, ce qui laissait `lint:effect:ast` rouge.

