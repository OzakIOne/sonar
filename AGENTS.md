# AGENTS.md — sonar

## Mission

Application musicale self-hosted : serveur chez l'utilisateur, clients qui s'y connectent, bibliothèque possédée + acquisition à la demande. Le différenciateur est le **moteur de tags et de playlists**, pas la plomberie audio.

Ce fichier est le contrat de travail de tous les agents. Il prime sur les habitudes génériques. Les décisions produit vivent dans `docs/spec/00-decisions.md`, le domaine dans `docs/spec/01-domain.md`, le vocabulaire dans `docs/glossary.md`.

## Boucle de travail (méthode Pocock)

Chaque tranche suit cet ordre. Ne jamais sauter une étape parce que « c'est évident ».

1. **Grill** — sur une décision difficile, une seule question à la fois. Sur une décision facile, grouper. Toute question doit proposer une réponse recommandée. Les faits se cherchent, ne se demandent jamais à l'humain.
2. **Docs de domaine** — tout terme nouveau entre dans `docs/glossary.md` dans le même commit. Toute décision coûteuse à inverser entre dans `docs/adr/NNNN-titre.md` (statut, contexte, décision, conséquences). Un ADR remplace un débat, il ne le raconte pas.
3. **Prototype** — quand une interaction est incertaine, produire 2 à 3 variantes jetables dans `docs/prototypes/`, l'humain choisit, la variante retenue devient la référence. Ne jamais implémenter une UI incertaine en dur.
4. **Spec** — `docs/spec/features/<tranche>.md` : user stories, règles métier, hors périmètre, erreurs attendues.
5. **Tickets** — `docs/tickets/S<n>-<NNN>-<slug>.md`, un ticket = un agent = un commit, avec dépendances explicites, critères d'acceptation vérifiables et commande de vérification.
6. **Implémentation** — un ticket à la fois. Interdit : refactor au passage, endpoint hors contrat, dépendance nouvelle non justifiée, commentaire qui explique le code.
7. **Review** — revue indépendante par un agent qui n'a pas écrit le code, plus la suite de conformité. Distinguer **porte à double sens** (réversible, on fusionne) et **porte à sens unique** (migration, format de fichier, schéma public : revue humaine obligatoire).
8. **Retro** — après chaque tranche : analyser les sessions et les remarques de review, puis corriger **le système** (lint, script de vérification, AGENTS.md, skill), pas seulement le code. Les corrections atterrissent dans un check qui échoue, jamais dans une consigne de plus.

## Non négociables

- **Contrat d'abord** : aucun code applicatif avant le gel de `docs/spec/contract/openapi.yaml`. Toute feature absente du contrat n'existe pas ; toute feature du contrat est couverte par la conformité.
- **Source de vérité** : `docs/spec/01-domain.md` (sémantique), `openapi.yaml` (surface HTTP), `packages/contract/db/schema.sql` (schéma logique). En cas de conflit, 01-domain gagne, puis on corrige le reste dans le même commit.
- **Deux backends, zéro code partagé** : `apps/server-effect` (TypeScript/Effect) et `apps/server-go` (fork Navidrome). Ils partagent le contrat et les tests de conformité, rien d'autre.
- **Aucune donnée perdue** : toute migration est réversible ou sauvegardée. Une suppression d'utilisateur ou de bibliothèque est une porte à sens unique.
- **Secrets hors du repo** : jamais dans un fichier, un test, un log. Le CLI `secret` (Bitwarden) est la seule source ; les alias connus sont `LASTFM_API_KEY`, `LASTFM_SHARED_SECRET`.
- **Pas d'hypothèse localhost** : base URL, chemins de stockage et secrets viennent de la config.
- **FR par défaut** : toute chaîne visible passe par une clé i18n, jamais en dur dans un composant.

## Stack

| Couche | Choix |
| --- | --- |
| Backend A | TypeScript, Effect 4.x, Node ≥ 22, SQLite (WAL), ffmpeg |
| Backend B | Go, fork Navidrome, même contrat |
| Client | Effect UI (snapshot épinglé), Vite, CSS Sonar |
| Tests | Vitest, suite de conformité HTTP pilotée par le contrat |
| Lint/format | Oxlint type-aware + Oxfmt, quatre couches et versions épinglées fixées par [ADR-0024](docs/adr/0024-lint-effect-quatre-couches.md) |
| Emballage | pnpm 12, monorepo |
| Machines d'état | `@typeonce/effect-machine` (`0.48.0` épinglé, 100 % Effect-natif Schema-first), périmètre et porte de sortie fixés par [ADR-0019](docs/adr/0019-machines-etat-xstate-effect.md) |
| Déploiement | docker compose (OrbStack sur Mac), mode natif pour le dev |

### Effect UI — garde-fous

- Les transitions de `Model` sont pures ; les effets passent par les commandes, requêtes, abonnements et montages du runtime.
- Le client parle aux backends via `@sonar/api-client`, pas via les services de `server-effect`.
- Les composants avec un brouillon ou des requêtes associés à une entité sont identifiés par la clé de cette entité.
- L'état qui doit survivre au rechargement ou au partage vit dans l'URL (`Router.patchSearch`) ou dans une query (`persist: true`), pas dans une copie du Model.
- Une liste paginée utilise `Query.InfiniteService` et `$.loadMore`/`$.reset` ; le polling utilise `refetchInterval`, jamais une boucle `Effect.sleep`.
- Un écran qui édite un brouillon bloque la navigation avec `Router.blocked` et déclare un `restore` sûr plutôt que `restore: false`.
- Les formulaires et dialogues réutilisent `Validation` et `@effect/ui-kit` ; les schémas de contrat viennent de `effect-pages/schemas.ts`.
- Vérifier les API dans la documentation du snapshot installé, puis dans un test qui tourne.

### Effect — garde-fous

- Suivre le skill projet `.agents/skills/effect/SKILL.md` (Effect v4 : `Effect.fn("Domain.operation")`, `Context.Service` + `Layer.effect`, `Schema.TaggedError`, `Config`, `Cache` plutôt que des `Map` manuelles, `Schedule`, `Stream`).
- `Effect.gen` + `Effect.fn` + `Effect.withSpan` ; `Schema` aux frontières ; `Config` pour toute configuration ; pas de `throw` dans `Effect.gen` ; pas de `Effect.run*` dans un service ; erreurs typées (`Schema.TaggedError`).
- Une seule façon d'atteindre la base : la couche de repository. Aucun composant HTTP n'écrit de SQL.
- Les handlers HTTP ne font que : valider (Schema), appeler un service, sérialiser. La logique vit dans les services.

## Conventions de code

- Fichiers en kebab-case, exports nommés, flèches, un objet d'arguments au-delà de deux paramètres.
- Pas de commentaire par défaut. Un commentaire n'est acceptable que s'il explique un **pourquoi** non déductible, et alors il vit plutôt dans un ADR.
- Pas de `as`, pas de `!`, pas de `any`. Parsing aux frontières avec Schema.
- Pas de code mort, pas de paramètre inutilisé, pas d'export non consommé.
- Messages d'erreur en français côté UI, en anglais côté logs.
- Aucune dépendance ajoutée sans une ligne dans l'ADR ou le ticket qui la justifie.

## Vérification

Une tâche n'est finie que si ces commandes passent, dans cet ordre :

```bash
pnpm check         # lint sur quatre couches, typecheck, tests, fmt, contrat
pnpm conformance   # conformité Effect jetable par défaut (ou SONAR_BASE_URL=<url> pour Go/externe)
```

- `pnpm check` enchaîne les quatre couches de lint fixées par [ADR-0024](docs/adr/0024-lint-effect-quatre-couches.md) — structurel (`lint:effect:ast`), sémantique (`lint:effect`), typé (`lint:effect:tsgo`), anti-slop (`lint`) — puis le typage, Vitest et les fixtures de règles, le format et le contrat. Détail des règles et des versions épinglées dans [tools/oxlint/README.md](tools/oxlint/README.md).
- Une règle de lint ne se désactive pas en silence : elle se mesure sur le code existant, puis devient un ticket avec son nombre d'occurrences.
- Le résultat observé se cite dans le compte rendu. « Ça marche » sans commande ni sortie n'est pas une preuve.
- La conformité tourne contre **chaque** backend, jamais contre un mock.
- Un ticket qui touche le contrat doit prouver que `GET /openapi.json` est identique au fichier gelé.

## Revue

- Un agent implémente, un **autre** relit. Le relecteur cherche : comportement non couvert par un test, écart au contrat, perte de données, injection/permission, code mort, dépendance inutile, commentaire inutile.
- Toute remarque acceptée devient soit un correctif, soit un check automatique, soit un ADR. Un commentaire de review ne se perd pas.
- Les grosses livraisons se découpent en commits/PR successifs : d'abord les portes à double sens, la porte à sens unique en dernier, activation finale après vérification.

## Git

- `jj` uniquement, jamais `git` en direct.
- Un ticket = un commit décrit ; les commits se regroupent en une tranche.
- Une branche publiée ne se force jamais : les corrections sont de nouveaux commits.
- Messages de commit : `type(scope): impératif` sans emoji ni point final.

## Backlog

- Chaque ticket a : objectif, hors périmètre, dépendances, critères d'acceptation, commande de vérification, notes de conception si nécessaire.
- Un ticket se ferme quand ses critères passent **et** que la conformité reste verte.
- Un ticket bloqué se marque `blocked` avec la condition concrète et la décision humaine nécessaire.

## Répertoires

```
docs/adr/             décisions durable
docs/glossary.md      vocabulaire du domaine
docs/prototypes/      variantes UI jetables
docs/spec/            décisions, domaine, contrat, schéma DB, conformité
docs/spec/features/   specs par tranche
docs/tickets/         tickets exécutables
apps/server-effect/   backend A
apps/server-go/       backend B (fork Navidrome)
apps/web/             client Effect UI + Vite
packages/contract/    openapi gelé, schémas générés/partagés
packages/conformance/ suite de conformité + fixtures
tools/                plugins Oxlint, règles ast-grep et leurs fixtures
```
